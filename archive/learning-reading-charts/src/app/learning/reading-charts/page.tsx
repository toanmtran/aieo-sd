'use client'

import React, { useState, useEffect, useRef, useCallback } from 'react'
import Script from 'next/script'
import Sidebar from '@/components/layout/Sidebar'
import { useAuth } from '@/components/auth/AuthProvider'
import SignInButton from '@/components/auth/SignInButton'

/* ── Auto-resizing iframe ────────────────────────────────────────────────── */
function ChartFrame({ src }: { src: string }) {
  const ref = useRef<HTMLIFrameElement>(null)
  const [height, setHeight] = useState(280)

  useEffect(() => {
    function handler(e: MessageEvent) {
      if (e.data?.type === 'chart-resize' && e.source === ref.current?.contentWindow) {
        setHeight(e.data.height)
      }
    }
    window.addEventListener('message', handler)
    return () => window.removeEventListener('message', handler)
  }, [])

  return (
    <div className="my-5 max-w-[640px] mx-auto">
      <iframe
        ref={ref}
        src={src}
        title="chart"
        style={{ width: '100%', height: `${height}px`, border: 'none', display: 'block' }}
        scrolling="no"
      />
    </div>
  )
}

/* ── Collapsible answer ──────────────────────────────────────────────────── */
function Answer({ html }: { html: string }) {
  const [open, setOpen] = useState(false)
  const ref = useRef<HTMLDivElement>(null)
  const { user, loading: authLoading } = useAuth()

  useEffect(() => {
    if (open && user && !authLoading && ref.current) {
      const timer = setTimeout(() => {
        if ((window as any).MathJax?.typesetPromise && ref.current) {
          ; (window as any).MathJax.typesetPromise([ref.current]).catch(() => { })
        }
      }, 40)
      return () => clearTimeout(timer)
    }
  }, [open, user, authLoading, html])

  const toggle = useCallback(() => {
    setOpen(o => !o)
  }, [])

  return (
    <div className="mt-4 mb-2">
      <button
        onClick={toggle}
        className="inline-flex items-center gap-1.5 text-sm font-semibold text-teal hover:text-[#6cd4c4] transition-colors"
      >
        <svg
          width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor"
          strokeWidth="2.5" strokeLinecap="round"
          style={{ transform: open ? 'rotate(90deg)' : 'rotate(0deg)', transition: 'transform 0.2s' }}
        >
          <polyline points="9 18 15 12 9 6" />
        </svg>
        {open ? 'Hide Answer' : 'Show Answer'}
      </button>

      {open && (
        <div
          ref={ref}
          className="mt-3 pl-5 border-l-2 border-[rgba(69,188,169,0.3)]"
          style={{ animation: 'fadeIn 0.25s ease both' }}
        >
          {!authLoading && !user ? (
            <div className="py-4 flex flex-col items-center">
              <p className="text-base text-text font-medium mb-4">Sign in to view the answer</p>
              <SignInButton nextPath="/learning/reading-charts" />
            </div>
          ) : (
            <div dangerouslySetInnerHTML={{ __html: html }} />
          )}
        </div>
      )}
    </div>
  )
}

/* ── Questions ───────────────────────────────────────────────────────────── */
const Q: { num: number; text: React.ReactNode; choices?: string[]; chart?: string; answer: string }[] = [
  {
    num: 1,
    text: `The table below shows changes in the numbers of residents cycling to work in different areas of the UK between 2001 and 2011. Without using a calculator, what is the proportion of Inner London\u2019s 2011 figure to its 2001 figure?`,
    chart: '/learning/charts/q1-cycling-table.html',
    answer: `<p>Let \\(F_1\\) and \\(F_2\\) represent the number of cycling commuters in Inner London in 2001 and 2011, respectively.</p>
<p>Based on the table, the percentage change was \\(144\\%\\).</p>
<p>$$\\text{Percentage change}=\\frac{\\text{Change}}{\\text{Initial value}}=\\frac{F_2-F_1}{F_1}=\\frac{F_2}{F_1}-1=144\\%$$</p>
<p>$$\\Rightarrow\\frac{F_2}{F_1}=244\\%$$</p>`,
  },
  {
    num: 2,
    text: `The chart below shows the water levels in six Australian cities in October 2009 and 2010. Assuming that the reservoir capacity in each city remained constant during this period, which of the following statements is supported by the chart?`,
    choices: [
      'A. In October 2010, the amount of water in Sydney\u2019s reservoir was twice that recorded in Melbourne.',
      'B. In October 2009, there was more water in Canberra\u2019s reservoir than in Melbourne\u2019s.',
      'C. In October 2009, the water level in Darwin\u2019s reservoir was approximately 45% of its maximum capacity, and this figure had fallen to 25% by October 2010. This indicates that the water level in Darwin\u2019s reservoir declined over the period.',
    ],
    chart: '/learning/charts/q2-water-levels.html',
    answer: `<p>The figures shown are proportions of maximum capacity, not actual water levels. For example, the figure for Sydney in October 2010 means:</p>
<p>$$\\frac{\\text{Water level in Sydney's reservoir in 2010}}{\\text{Maximum capacity of Sydney's reservoir}}=80\\%$$</p>
<p>Similarly:</p>
<p>$$\\frac{\\text{Water level in Melbourne's reservoir in 2010}}{\\text{Maximum capacity of Melbourne's reservoir}}=40\\%$$</p>
<p>Without knowing the maximum capacity of each reservoir, it is impossible to determine whether the actual amount of water in Sydney\u2019s reservoir was twice that of Melbourne\u2019s in 2010. Therefore, <strong>A is not supported</strong>.</p>
<p><strong>B is also not supported</strong> for the same reason. The bars show proportions relative to each city\u2019s own capacity. If Melbourne\u2019s reservoir had a much larger capacity, its actual water level could still have been higher.</p>
<p><strong>C is supported by the chart.</strong> Since the maximum capacity is assumed constant, a fall in the percentage must reflect a fall in the actual water level.</p>`,
  },
  {
    num: 3,
    text: `The chart below shows the percentage of people of different age groups who went to the cinema once a month or more in one European country from 2000 to 2011.\n\nIn 2011, approximately 30% of people aged 7 to 14 in this country went to the cinema at least once a month. Can you come up with a formula for calculating this percentage?`,
    chart: '/learning/charts/q3-cinema.html',
    answer: `<p>The percentage of people aged 7 to 14 who visited the cinema at least once a month in 2011 is:</p>
<p>$$\\frac{\\text{Number of people aged 7\u201314 who visited the cinema }\\geq\\text{ once/month in 2011}}{\\text{Total number of people aged 7\u201314 in the country in 2011}}$$</p>`,
  },
  {
    num: 4,
    text: `Which of the following statements is supported by the line graph above?`,
    choices: [
      'A. In 2004, a greater number of people aged 7 to 14 went to the cinema at least once a month than people aged 35 and over.',
      'B. The number of people aged 35 and over who went to the cinema at least once a month increased over the period.',
    ],
    answer: `<p><strong>A is not supported.</strong> Without population data for each age group in 2004, it is impossible to determine whether the <em>number</em> of people aged 7 to 14 who attended the cinema was greater than those aged 35 and over.</p>
<p><strong>B is also not supported.</strong> The population aged 35 and over may have changed during the period. Even though the percentage increased, we cannot conclude that the actual number also increased.</p>
<p>For example, suppose the population aged 35 and over was 2 million in 2000. At 2%, the number who attended the cinema at least once a month would have been:</p>
<p>$$2\\% \\times 2{,}000{,}000 = 40{,}000$$</p>
<p>If the population later fell to 200,000 in 2011, then at 13%:</p>
<p>$$13\\% \\times 200{,}000 = 26{,}000$$</p>
<p>This is lower than the figure in 2000.</p>`,
  },
  {
    num: 5,
    text: `The chart below shows the percentage of people in the UK who ate five portions of fruit and vegetables per day in 2006, by age group.\n\nWhich of the following statements is supported by the chart?`,
    choices: [
      'A. In the UK, females under the age of 64 became more likely to consume five portions of fruit and vegetables per day as they got older.',
      'B. In 2006, approximately equal proportions of males and females aged 75 in the UK consumed five portions of fruit and vegetables per day.',
      'C. In 2006, close to 35% of British females aged 55 to 64 consumed five portions of fruit and vegetables per day.',
      'D. In 2006, about 50% of people aged 75 in the UK consumed five portions of fruit and vegetables per day.',
    ],
    chart: '/learning/charts/q5-fruit-veg.html',
    answer: `<p><strong>A</strong> may seem supported, but it is not. The chart shows that, across the age groups up to 64, a higher percentage of females consumed five portions as age increased. However, this is cross-sectional data from one year only (2006). We do not know whether the same women continued this pattern as they grew older. The differences may reflect generational differences rather than changes caused by ageing itself.</p>
<p><strong>B is not supported.</strong> The chart gives percentages, not population totals. Without knowing how many males and females were aged 75, we cannot conclude that approximately equal <em>numbers</em> met the guideline. Equal percentages do not necessarily mean equal numbers.</p>
<p><strong>C is not supported.</strong> The chart refers to the UK, not Britain. These terms are not identical, so the statement is not strictly accurate.</p>
<p><strong>D is also not supported.</strong> A combined percentage cannot be found by simply adding or averaging the male and female percentages without knowing the size of each group.</p>
<p>Therefore, <strong>none</strong> of the statements is supported by the chart.</p>`,
  },
  {
    num: 6,
    text: `How could the figures in this chart be calculated? For example, what would be a valid formula for obtaining the 29% shown in the pie chart for sodium?`,
    chart: '/learning/charts/q6-pie-charts.html',
    answer: `<p>The 29% shown in the pie chart represents the share of total sodium intake contributed by lunch. To calculate it:</p>
<p>$$\\text{Percentage of sodium contributed by lunch}=\\frac{\\text{Amount of sodium in lunch}}{\\text{Total amount of sodium in all typical meals}}$$</p>
<p>This is <strong>not</strong> the same as the percentage of sodium <em>within</em> lunch itself, which would be:</p>
<p>$$\\text{Percentage of sodium in lunch (relative to other nutrients)}=\\frac{\\text{Amount of sodium in lunch}}{\\text{Amount of sodium, saturated fat, and added sugar in lunch}}$$</p>
<p>The first percentage shows <strong>lunch\u2019s contribution to total sodium intake</strong>, while the second shows <strong>how much of lunch\u2019s measured nutrients is sodium</strong>.</p>`,
  },
  {
    num: 7,
    text: `The bar chart below provides information about how often people in the USA ate at fast food restaurants from 2003 to 2013.\n\nSimplify the following description:\n\n\u201cIn each of the three years, about 30% of Americans ate at fast food restaurants once a week, and about 30% ate there once or twice a month.\u201d`,
    chart: '/learning/charts/q7-fast-food.html',
    answer: `<p>About 30% of Americans dined in fast food restaurants once a week, and about 30% did so once or twice a month. This implies a total of 60% at these frequencies.</p>
<p>Once a week is four times a month, so \u201conce a week\u201d and \u201conce or twice a month\u201d equates to <strong>once to four times a month</strong>.</p>
<p>The original statement could be rewritten as: \u201cIn each of the three years, about 60% of Americans ate in fast food restaurants between once to four times a month.\u201d</p>`,
  },
  {
    num: 8,
    text: `How was the percentage for Brazil in 2012 calculated?`,
    choices: [
      'A. Number of secondary school teachers under 30 years of age in Brazil in 2012 \u00f7 Number of secondary school teachers under 30 years of age in the four countries in 2012',
      'B. Number of secondary school teachers under 30 years of age in Brazil in 2012 \u00f7 Number of secondary school teachers in the four countries in 2012',
      'C. Number of secondary school teachers under 30 years of age in Brazil in 2012 \u00f7 Number of secondary school teachers in Brazil in 2012',
      'D. Number of secondary school teachers under 30 years of age in Brazil in 2012 \u00f7 Average number of secondary school teachers under 30 years of age in Brazil from 2010 to 2017',
    ],
    chart: '/learning/charts/q8-teachers.html',
    answer: `<p><strong>C</strong> is the only correct choice.</p>`,
  },
  {
    num: 9,
    text: (
      <>
        A metric helps us describe the world in measurable terms. For example, in the line graph above, the percentage of secondary school teachers under 30 years of age in four countries allows us to compare those countries clearly. However, in academic writing, we are often more interested in the underlying meaning than in simply restating the figures.{'\n\n'}
        To improve both clarity and style, aim to interpret the data rather than repeat the metric itself.{'\n\n'}
        Consider the example below:{'\n\n'}
        <em>In 2010, the percentages of secondary school teachers under 30 years of age in Brazil and Luxembourg were much higher than those in Japan and the Czech Republic.</em>{'\n\n'}
        What does this actually mean? Rewrite the sentence by expressing the underlying insight without directly referring to the metric “percentage.”
      </>
    ),
    answer: `<p>A higher percentage of teachers under 30 indicates a younger teaching workforce.</p>
<p>Here\u2019s one way to do it:</p>
<p><em>\u201cIn 2010, Brazil and Luxembourg had much younger secondary school teaching workforces than Japan and the Czech Republic.\u201d</em></p>`,
  },
  {
    num: 10,
    text: (
      <>
        Building on the previous example, write a report for this task without using phrases such as “the number of people” or “the figure for.”{'\n\n'}
        Instead of simply stating the data, focus on interpreting its meaning. Whenever you want to include a specific detail, express what that detail suggests or reveals, rather than presenting it as a raw value.{'\n\n'}
        <strong>The bar chart below shows the results of a survey conducted over a three-year period to discover what people who live in London think of the city. Summarise the information by selecting and reporting the main features, and make comparisons where relevant.</strong>
        {' '}
        <a href="https://www.aieo.space/task/a4c880ca-b2a4-47f0-b5a3-221792c1ee8f" target="_blank" rel="noopener noreferrer" className="inline-flex items-center text-amber hover:text-[#f2ad88] transition-colors translate-y-[2px]" title="Go to task site">
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
            <path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6" />
            <polyline points="15 3 21 3 21 9" />
            <line x1="10" y1="14" x2="21" y2="3" />
          </svg>
        </a>
      </>
    ),
    chart: '/learning/charts/q10-london.html',
    answer: `<p>The bar chart presents the results of a three-year survey exploring what London residents regarded as the best aspects of living in the city.</p>
<p>Overall, the variety of shops remained the most attractive feature throughout the period. Museums and art galleries, along with transport, became more appreciated over time, whereas several other aspects lost some appeal.</p>
<p>At the start of the survey, the variety of shops stood out as the city\u2019s greatest strength, chosen by nearly half of residents (45%). Although enthusiasm eased slightly to 43% by the final year, it still ranked first. Job opportunities and the mix of people were the next most valued aspects, attracting around 38% and 36% respectively, though both declined modestly to approximately 35% by the end of the period.</p>
<p>Cultural attractions gained popularity during the survey. Support for museums and art galleries rose from 22% to 26%, making this one of the few areas to show consistent growth. London\u2019s transport system followed a similar upward pattern, climbing from 22% to 25%. Nightlife, however, declined by around 3%, settling at 22% in the final year.</p>
<p style="margin-top:12px;color:rgba(230,223,206,0.45);font-size:13px">(181 words)</p>`,
  },
]

/* ── Render a choice with styled letter ──────────────────────────────────── */
function Choice({ text }: { text: string }) {
  const match = text.match(/^([A-D])\.\s*(.*)/)
  if (!match) return <p className="text-base text-text leading-relaxed">{text}</p>
  return (
    <p className="text-base text-text leading-relaxed">
      <span className="text-amber font-semibold">{match[1]}.</span> {match[2]}
    </p>
  )
}

/* ── Page ─────────────────────────────────────────────────────────────────── */
export default function ReadingChartsPage() {
  const { user, loading: authLoading } = useAuth()

  return (
    <>
      <Script id="mathjax-cfg" strategy="beforeInteractive">{`
        window.MathJax = {
          tex: { inlineMath: [['\\\\(','\\\\)']], displayMath: [['$$','$$']], processEscapes: true },
          options: { skipHtmlTags: ['script','noscript','style','textarea','pre'] }
        };
      `}</Script>
      <Script src="https://cdn.jsdelivr.net/npm/mathjax@3/es5/tex-chtml.js" strategy="afterInteractive" />

      <style>{`
        @keyframes fadeIn {
          from { opacity: 0; transform: translateY(8px); }
          to   { opacity: 1; transform: translateY(0); }
        }
        .answer-prose p { color: rgba(230,223,206,0.85); font-size: 16px; line-height: 1.8; margin-bottom: 8px; }
        .answer-prose strong { color: #e6dfce; }
        .answer-prose em { color: rgba(230,223,206,0.7); }
        .MJX-TEX { color: #e6dfce !important; }
      `}</style>

      <div className="flex">
        <Sidebar />
        <div className={`flex-1 ${(!authLoading && !user) ? '' : 'lg:ml-64'}`}>
          <div className="page-container pt-10 pb-24 max-w-3xl mx-auto px-6">

            {/* Header */}
            <div className="mb-10">
              <p className="text-xs font-bold tracking-[2px] uppercase text-dim mb-2">Learning &middot; Task 1</p>
              <h1 className="text-3xl font-bold tracking-tight mb-2">Reading Charts</h1>
              <p className="text-dim text-sm">Practice interpreting data from tables and charts.</p>
            </div>

            {/* Questions — simple flowing list */}
            <div className="space-y-12">
              {Q.map((q, i) => (
                <section key={i}>
                  {/* Question number + text */}
                  <div className="flex items-start gap-3">
                    <span className="flex-shrink-0 w-8 h-8 rounded-full bg-[rgba(239,157,106,0.12)] border border-[rgba(239,157,106,0.2)] text-amber text-sm font-bold flex items-center justify-center mt-0.5">
                      {q.num}
                    </span>
                    <p className="text-base leading-relaxed text-text whitespace-pre-line">{q.text}</p>
                  </div>

                  {/* Choices */}
                  {q.choices && (
                    <div className="mt-3 space-y-1.5 pl-11">
                      {q.choices.map((c, ci) => (
                        <Choice key={ci} text={c} />
                      ))}
                    </div>
                  )}

                  {/* Chart */}
                  {q.chart && <ChartFrame src={q.chart} />}

                  {/* Answer toggle */}
                  <div className="answer-prose">
                    <Answer html={q.answer} />
                  </div>

                  {/* Divider (except last) */}
                  {i < Q.length - 1 && (
                    <div className="mt-10 border-t border-[rgba(255,255,255,0.06)]" />
                  )}
                </section>
              ))}
            </div>
          </div>
        </div>
      </div>
    </>
  )
}
