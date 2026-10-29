const fs = require('fs');
const readline = require('readline');
const https = require('https');

// Load environment variables from .env.local if present
try {
  const envBuf = fs.readFileSync('.env.local');
  let encoding = 'utf8';
  if (envBuf.length >= 2 && envBuf[0] === 0xFF && envBuf[1] === 0xFE) encoding = 'utf16le';
  else if (envBuf.length >= 2 && envBuf[0] === 0xFE && envBuf[1] === 0xFF) encoding = 'utf16le'; // Node doesn't natively support utf16be well, but usually it's LE on Windows.
  
  const envFile = envBuf.toString(encoding);
  envFile.split('\n').forEach(line => {
    // Remove null bytes, carriage returns, and trim
    const cleanLine = line.replace(/[\r\0]/g, '').trim();
    if (!cleanLine || cleanLine.startsWith('#')) return;
    const match = cleanLine.match(/^([^=]+)=(.*)$/);
    if (match) {
      const key = match[1].trim();
      // Remove quotes if they exist around the value
      const value = match[2].trim().replace(/^['"](.*)['"]$/, '$1');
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

const SYSTEM_PROMPT = '';  // Removed: the AI prompts are private (see src/lib/ai-prompts.ts).

const REFINEMENT_SYSTEM_PROMPT = '';  // Removed: the AI prompts are private (see src/lib/ai-prompts.ts).

async function callGemini(text, systemPrompt, highThinking) {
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
    
    const body = JSON.stringify({
      contents: [{ role: 'user', parts: [{ text }] }],
      systemInstruction: { parts: [{ text: systemPrompt }] },
      tools: [{ googleSearch: {} }],
      generationConfig: highThinking ? { thinkingConfig: { thinkingLevel: 'HIGH' } } : {},
    });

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
                process.stdout.write(p.text); // Stream to console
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

const rl = readline.createInterface({
  input: process.stdin,
  output: process.stdout
});

async function main() {
  if (!GEMINI_API_KEY) {
    console.error('Error: GEMINI_API_KEY is not set. Please set it as an environment variable or in .env.local');
    process.exit(1);
  }

  console.log("=== AI Feedback Tester ===");
  rl.question('Do you want to use High Thinking? (yes/no): ', async (highThinkingAnswer) => {
    const isHighThinking = highThinkingAnswer.toLowerCase() === 'yes' || highThinkingAnswer.toLowerCase() === 'y';
    
    console.log('\nPlease paste your report text below. Press Enter twice (leave an empty line) to submit:');
    
    let reportText = '';
    let consecutiveEmptyLines = 0;
    
    rl.on('line', async (line) => {
      if (line.trim() === '') {
        consecutiveEmptyLines++;
      } else {
        consecutiveEmptyLines = 0;
      }

      if (consecutiveEmptyLines >= 2) {
        rl.pause();
        
        try {
          console.log('\n----------------------------------------');
          console.log('[ROUND 1] Starting...');
          console.log('----------------------------------------\n');
          
          const { reviewText: round1Text, usageMetadata: round1Usage } = await callGemini(reportText, SYSTEM_PROMPT, isHighThinking);
          
          let totalInput = round1Usage?.promptTokenCount || 0;
          let r1Thoughts = round1Usage?.thoughtsTokenCount || 0;
          let r1Text = round1Usage?.candidatesTokenCount || 0;
          let totalOutput = r1Thoughts + r1Text;
          
          console.log(`\n[Round 1 Tokens] Input: ${totalInput} | Output: ${r1Thoughts + r1Text} (Text: ${r1Text}, Thoughts: ${r1Thoughts})`);

          if (isHighThinking) {
            console.log('\n----------------------------------------');
            console.log('[ROUND 2] Starting Refinement...');
            console.log('----------------------------------------\n');
            
            try {
              const { reviewText: round2Text, usageMetadata: round2Usage } = await callGemini(round1Text, REFINEMENT_SYSTEM_PROMPT, true);
              
              let r2Input = round2Usage?.promptTokenCount || 0;
              let r2Thoughts = round2Usage?.thoughtsTokenCount || 0;
              let r2Text = round2Usage?.candidatesTokenCount || 0;
              let r2Output = r2Thoughts + r2Text;
              
              console.log(`\n[Round 2 Tokens] Input: ${r2Input} | Output: ${r2Output} (Text: ${r2Text}, Thoughts: ${r2Thoughts})`);
              
              totalInput += r2Input;
              totalOutput += r2Output;
              
              console.log(`\n========================================`);
              console.log(`[TOTAL COMBINED] Input: ${totalInput} | Output: ${totalOutput}`);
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
      } else {
        if (consecutiveEmptyLines < 2) {
          reportText += line + '\n';
        }
      }
    });
  });
}

main();
