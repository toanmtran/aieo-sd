const fs = require('fs');
const readline = require('readline');
const https = require('https');

// Load environment variables from .env.local if present
try {
  const envBuf = fs.readFileSync('.env.local');
  let encoding = 'utf8';
  if (envBuf.length >= 2 && envBuf[0] === 0xFF && envBuf[1] === 0xFE) encoding = 'utf16le';
  else if (envBuf.length >= 2 && envBuf[0] === 0xFE && envBuf[1] === 0xFF) encoding = 'utf16le';

  const envFile = envBuf.toString(encoding);
  envFile.split('\n').forEach(line => {
    const cleanLine = line.replace(/[\r\0]/g, '').trim();
    if (!cleanLine || cleanLine.startsWith('#')) return;
    const match = cleanLine.match(/^([^=]+)=(.*)$/);
    if (match) {
      const key = match[1].trim();
      const value = match[2].trim().replace(/^['"](.*)['"]\$/, '$1');
      if (!process.env[key]) {
        process.env[key] = value;
      }
    }
  });
} catch (e) {
  // Ignore if file doesn't exist
}

const GEMINI_API_KEY = process.env.GEMINI_API_KEY || '';
const MODEL = process.env.GEMINI_MODEL || ''; // Supply your own test model.

const path = require('path');

// Pull the live Task 2 prompts straight out of the Edge Function source so
// the test always matches what production sends.
function extractTemplateLiteral(source, constName) {
  const marker = `const ${constName} = \``;
  const start = source.indexOf(marker);
  if (start === -1) throw new Error(`Could not find ${constName} in index.ts`);
  let i = start + marker.length;
  let body = '';
  while (i < source.length) {
    const ch = source[i];
    if (ch === '\\' && source[i + 1] === '`') { body += '`'; i += 2; continue; }
    if (ch === '`') return body;
    body += ch;
    i++;
  }
  throw new Error(`Unterminated template literal for ${constName}`);
}

const EDGE_FN_SOURCE = fs.readFileSync(
  path.join(__dirname, 'supabase', 'functions', 'ai-feedback', 'index.ts'),
  'utf8',
).replace(/\r\n/g, '\n');

const SYSTEM_PROMPT = extractTemplateLiteral(EDGE_FN_SOURCE, 'TASK2_SYSTEM_PROMPT');
const REFINEMENT_SYSTEM_PROMPT = extractTemplateLiteral(EDGE_FN_SOURCE, 'TASK2_REFINEMENT_SYSTEM_PROMPT');

function wrapStudentSubmission(text) {
  const sanitised = text.replace(/<\/?student_submission>/gi, '');
  return `<student_submission>\n${sanitised}\n</student_submission>`;
}

function wrapPreviousReview(text) {
  const sanitised = text.replace(/<\/?previous_review>/gi, '');
  return `<previous_review>\n${sanitised}\n</previous_review>`;
}

function wrapTaskPrompt(text) {
  if (!text) return '';
  const sanitised = text.replace(/<\/?task_prompt>/gi, '');
  return `<task_prompt>\n${sanitised}\n</task_prompt>`;
}

function buildRound1Input(taskPrompt, accepted) {
  const taskBlock = wrapTaskPrompt(taskPrompt)
  const submissionBlock = wrapStudentSubmission(accepted)
  return taskBlock ? `${taskBlock}\n\n${submissionBlock}` : submissionBlock
}

// thinkingLevel: 'HIGH' | 'MEDIUM' | 'LOW' — mirrors the Edge Function's
// callGemini signature. Production uses HIGH for round 1, MEDIUM for
// Task 2 round 2.
async function callGemini(text, systemPrompt, thinkingLevel = 'HIGH') {
  return new Promise((resolve, reject) => {
    let loadingDots = 0;
    process.stdout.write('Processing');
    const loadingInterval = setInterval(() => {
      loadingDots = (loadingDots + 1) % 4;
      process.stdout.write('\rProcessing' + '.'.repeat(loadingDots) + ' '.repeat(3 - loadingDots));
    }, 500);

    let clearedLoading = false;
    const clearLoading = () => {
      if (!clearedLoading) {
        clearInterval(loadingInterval);
        process.stdout.write('\r' + ' '.repeat(20) + '\r');
        clearedLoading = true;
      }
    };

    const url = new URL(`https://generativelanguage.googleapis.com/v1beta/models/${MODEL}:streamGenerateContent?alt=sse&key=${encodeURIComponent(GEMINI_API_KEY)}`);

    const payload = {
      contents: [{ role: 'user', parts: [{ text }] }],
      systemInstruction: { parts: [{ text: systemPrompt }] },
      generationConfig: thinkingLevel === 'HIGH' ? { thinkingConfig: { thinkingLevel: 'HIGH' } } : {},
    };

    const body = JSON.stringify(payload);

    const options = {
      hostname: url.hostname,
      path: url.pathname + url.search,
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Content-Length': Buffer.byteLength(body),
      },
    };

    const req = https.request(options, (res) => {
      if (res.statusCode !== 200) {
        clearLoading();
        let errorData = '';
        res.on('data', chunk => { errorData += chunk; });
        res.on('end', () => {
          reject(new Error(`Gemini API returned status ${res.statusCode}: ${errorData}`));
        });
        return;
      }

      let reviewText = '';
      let sseBuffer = '';
      let usageMetadata = null;

      res.on('data', (chunk) => {
        sseBuffer += chunk.toString();
        const lines = sseBuffer.split('\n');
        sseBuffer = lines.pop() || '';

        for (const line of lines) {
          if (!line.startsWith('data: ')) continue;
          const jsonStr = line.slice(6).trim();
          if (!jsonStr || jsonStr === '[DONE]') continue;
          try {
            const chunk = JSON.parse(jsonStr);
            const parts = chunk?.candidates?.[0]?.content?.parts || [];
            for (const p of parts) {
              if (p.thought) continue;
              if (p.text) {
                clearLoading();
                reviewText += p.text;
                process.stdout.write(p.text);
              }
            }
            if (chunk.usageMetadata) {
              usageMetadata = chunk.usageMetadata;
            }
          } catch (e) {
            // skip
          }
        }
      });

      res.on('end', () => {
        clearLoading();
        console.log('\n');
        resolve({ reviewText, usageMetadata });
      });
    });

    req.on('error', (e) => {
      clearLoading();
      reject(e);
    });

    req.write(body);
    req.end();
  });
}

function formatElapsed(ms) {
  const secs = (ms / 1000).toFixed(1);
  return `${secs}s`;
}

async function main() {
  if (!GEMINI_API_KEY) {
    console.error('Error: GEMINI_API_KEY is not set. Please set it as an environment variable or in .env.local');
    process.exit(1);
  }

  const rl = readline.createInterface({
    input: process.stdin,
    output: process.stdout
  });

  console.log("=== AI Feedback Tester (Task 2) ===");

  const highThinkingAnswer = await new Promise(resolve => {
    rl.question('Do you want to use High Thinking? (yes/no): ', resolve);
  });
  const isHighThinking = highThinkingAnswer.toLowerCase() === 'yes' || highThinkingAnswer.toLowerCase() === 'y';

  console.log('\nPlease paste the EXAM QUESTION (Task Prompt) below. Press Enter twice (leave an empty line) to submit:');
  const taskPrompt = await new Promise(resolve => {
    let text = '';
    let consecutiveEmptyLines = 0;
    let done = false;

    rl.on('line', (line) => {
      if (done) return;
      if (line.trim() === '') {
        consecutiveEmptyLines++;
      } else {
        consecutiveEmptyLines = 0;
      }
      if (consecutiveEmptyLines >= 2) {
        done = true;
        // Pause here so we can ask the next question without overlapping lines
        resolve(text.trim());
      } else {
        text += line + '\n';
      }
    });
  });

  console.log('\nPlease paste the ESSAY TEXT below. Press Enter twice (leave an empty line) to submit:');
  const reportText = await new Promise(resolve => {
    let text = '';
    let consecutiveEmptyLines = 0;
    let done = false;

    // We can re-use rl.on('line') if we carefully detach or rely on a new guard.
    // However, readline event handlers stack. Let's just remove all listeners first.
    rl.removeAllListeners('line');

    rl.on('line', (line) => {
      if (done) return;
      if (line.trim() === '') {
        consecutiveEmptyLines++;
      } else {
        consecutiveEmptyLines = 0;
      }
      if (consecutiveEmptyLines >= 2) {
        done = true;
        resolve(text.trim());
      } else {
        text += line + '\n';
      }
    });
  });

  try {
    console.log('\n----------------------------------------');
    console.log('[ROUND 1] Starting (thinking: HIGH)...');
    console.log('----------------------------------------\n');

    const r1Start = Date.now();
    const round1Input = buildRound1Input(taskPrompt, reportText);
    const { reviewText: round1Text, usageMetadata: round1Usage } = await callGemini(round1Input, SYSTEM_PROMPT, 'HIGH');
    const r1Elapsed = Date.now() - r1Start;

    const r1Input = round1Usage?.promptTokenCount || 0;
    const r1Thoughts = round1Usage?.thoughtsTokenCount || 0;
    const r1TextTok = round1Usage?.candidatesTokenCount || 0;

    console.log(`[Round 1] Time: ${formatElapsed(r1Elapsed)} | Input: ${r1Input} | Output: ${r1Thoughts + r1TextTok} (Text: ${r1TextTok}, Thoughts: ${r1Thoughts})`);

    // Check for refusal sentinel — mirror production behaviour
    if (round1Text.trim() === '[NOT_TASK_2]') {
      console.log('\n⚠️  Model returned [NOT_TASK_2] — the submission does not appear to be an IELTS Task 2 essay.');
      rl.close();
      return;
    }

    if (isHighThinking) {
      console.log('\n----------------------------------------');
      console.log('[ROUND 2] Starting Refinement (thinking: HIGH)...');
      console.log('----------------------------------------\n');

      try {
        const r2Start = Date.now();
        const { reviewText: round2Text, usageMetadata: round2Usage } = await callGemini(wrapPreviousReview(round1Text), REFINEMENT_SYSTEM_PROMPT, 'HIGH');
        const r2Elapsed = Date.now() - r2Start;

        const r2Input = round2Usage?.promptTokenCount || 0;
        const r2Thoughts = round2Usage?.thoughtsTokenCount || 0;
        const r2TextTok = round2Usage?.candidatesTokenCount || 0;

        console.log(`[Round 2] Time: ${formatElapsed(r2Elapsed)} | Input: ${r2Input} | Output: ${r2Thoughts + r2TextTok} (Text: ${r2TextTok}, Thoughts: ${r2Thoughts})`);

        console.log(`\n========================================`);
        console.log(`[TOTAL] Time: ${formatElapsed(r1Elapsed + r2Elapsed)} | Input: ${r1Input + r2Input} | Output: ${r1Thoughts + r1TextTok + r2Thoughts + r2TextTok}`);
        console.log(`========================================\n`);

      } catch (err) {
        console.error('\n[ROUND 2] Failed. Falling back to Round 1 output.');
        console.error(err.message);
      }
    }

  } catch (err) {
    console.error('\nError during processing:', err.message);
  } finally {
    rl.close();
  }
}

main();
