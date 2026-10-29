# How to Create Diagram Code for Aieo Task 1

When creating a Task 1, you can include a chart/diagram either as an **image URL** or as **Chart.js code**. The code will be rendered in a glassmorphic card matching Aieo's design.

## Option 1: Image URL (Easiest)

Paste a direct URL to a publicly accessible image of your diagram.

## Option 2: Generate Chart.js Code via Google Gemini

### Step 1: Screenshot your diagram

Take a clear photo/screenshot of your IELTS Task 1 diagram.

### Step 2: Open Google Gemini

Go to [gemini.google.com](https://gemini.google.com) (free).

### Step 3: Use this exact prompt

Upload your diagram image and paste this prompt:

---

> Recreate this IELTS Task 1 chart as a Chart.js v2.9.4 configuration. Match the data closely.
>
> **Style requirements:**
> - Use `chartjs-plugin-rough@0.2.0` with: `{ roughness: 0.8, bowing: 0.5, fillStyle: 'hachure', fillWeight: 1, hachureAngle: -45, hachureGap: 4 }`
> - Font: `'Livvic', sans-serif`
> - Dark theme: text `rgba(230,223,206,0.4)`, grid `rgba(255,255,255,0.03)`, title `#ffffff`
> - Primary color: `#ef9d6a` (amber). Secondary: `rgba(69,188,169,0.25)` fill / `rgba(69,188,169,0.9)` border (teal). Third: `#b48ead` (purple)
> - `legend: { display: false }`, `tooltips: { enabled: false }`
> - Grid: `drawBorder: false`, subtle colors
>
> Output ONLY the JavaScript configuration object in this format:
> ```js
> {
>   type: '...',
>   data: { labels: [...], datasets: [...] },
>   options: { ... }
> }
> ```
>
> Here is an example of the expected output for a temperature/rainfall climograph:
> ```js
> {
>   type: 'bar',
>   data: {
>     labels: ['JAN','FEB','MAR','APR','MAY','JUN','JUL','AUG','SEP','OCT','NOV','DEC'],
>     datasets: [
>       { label: 'Temperature', type: 'line', data: [20,23,28,31,32,31,30,29,29,28,24,20], borderColor: '#ef9d6a', backgroundColor: 'rgba(239,157,106,0)', fill: false, borderWidth: 2.5, pointRadius: 0, pointHoverRadius: 6, lineTension: .4, yAxisID: 'yT' },
>       { label: 'Precipitation', type: 'bar', data: [15,20,35,50,100,260,330,325,295,150,20,10], backgroundColor: 'rgba(69,188,169,0.25)', borderColor: 'rgba(69,188,169,0.9)', borderWidth: 1, yAxisID: 'yP' }
>     ]
>   },
>   options: {
>     responsive: true, maintainAspectRatio: false,
>     animation: { duration: 1200, easing: 'easeOutQuart' },
>     title: { display: true, text: 'MONTHLY TEMPERATURE AND PRECIPITATION', fontSize: 12, fontFamily: "'Livvic',sans-serif", fontColor: '#ffffff', padding: 16, fontStyle: '600' },
>     legend: { display: false }, tooltips: { enabled: false },
>     plugins: { rough: { roughness: 0.8, bowing: 0.5, fillStyle: 'hachure', fillWeight: 1, hachureAngle: -45, hachureGap: 4 } },
>     scales: {
>       yAxes: [
>         { id: 'yP', position: 'left', scaleLabel: { display: true, labelString: 'PRECIPITATION (MM)', fontColor: 'rgba(69,188,169,0.7)' }, ticks: { min: 0, max: 350, stepSize: 50, fontColor: 'rgba(230,223,206,0.4)', fontSize: 10 }, gridLines: { color: 'rgba(255,255,255,0.03)', drawBorder: false } },
>         { id: 'yT', position: 'right', scaleLabel: { display: true, labelString: 'TEMPERATURE (°C)', fontColor: 'rgba(239,157,106,0.7)' }, ticks: { min: -30, max: 40, stepSize: 10, fontColor: 'rgba(230,223,206,0.4)', fontSize: 10 }, gridLines: { display: false } }
>       ],
>       xAxes: [{ gridLines: { display: false }, ticks: { fontColor: 'rgba(255,255,255,0.6)', fontSize: 10 } }]
>     }
>   }
> }
> ```
>
> And here is a line chart example for comparison data:
> ```js
> {
>   type: 'line',
>   data: {
>     labels: ['1999','2001','2003','2005','2007','2009'],
>     datasets: [
>       { label: 'USA', data: [25.1,40,50,70,73.8,79], borderColor: '#45bca9', fill: false, borderWidth: 2.5, pointRadius: 5, pointBackgroundColor: '#45bca9', pointBorderColor: '#080b10', pointBorderWidth: 2, lineTension: 0.4 },
>       { label: 'Canada', data: [10,27,60,70,80,100], borderColor: '#ef9d6a', fill: false, borderWidth: 2.5, pointRadius: 5, pointBackgroundColor: '#ef9d6a', pointBorderColor: '#080b10', lineTension: 0.4 },
>       { label: 'Mexico', data: [5,9,18,25.1,28,36.3], borderColor: '#b48ead', fill: false, borderWidth: 2.5, pointRadius: 5, pointBackgroundColor: '#b48ead', pointBorderColor: '#080b10', lineTension: 0.4 }
>     ]
>   },
>   options: { ... }
> }
> ```

---

### Step 4: Copy and paste

Copy Gemini's output and paste it into the "Chart.js Code" field when creating a Task 1 on Aieo.

### Supported chart types

- **Bar charts** — `type: 'bar'`
- **Line charts** — `type: 'line'`
- **Mixed** (bar + line) — set `type: 'bar'` at root, individual datasets can override
- **Pie / Doughnut** — `type: 'pie'` or `type: 'doughnut'`
- For maps or process diagrams, use an **image URL** instead

### Troubleshooting

- The code should be a plain JS object: `{ type: ..., data: ..., options: ... }`
- Don't include `new Chart(...)` — just the config object
- Don't include any `import` statements
- If the chart doesn't render, check the browser console for errors
