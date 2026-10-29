// Featured tasks configuration
// To change featured tasks, update the IDs in seed.sql and re-run it.
// The chart/illustration code here matches the system task IDs.

export interface FeaturedTask {
  taskId: string
  title: string
  type: 'task1' | 'task2'
  prompt: string
  previewType: 'chart' | 'illustration'
}

// System task IDs (must match seed.sql)
export const SYSTEM_TASK_IDS = {
  KOLKATA: 'a0000001-0000-0000-0000-000000000001',
  INTERNET: 'a0000001-0000-0000-0000-000000000002',
  HOTEL: 'a0000001-0000-0000-0000-000000000003',
  MEDIA: 'a0000001-0000-0000-0000-000000000004',
  PRISON: 'a0000001-0000-0000-0000-000000000005',
  ENVIRONMENT: 'a0000001-0000-0000-0000-000000000006',
}

// Chart 1: Kolkata Temperature & Precipitation (Chart.js config)
export const CHART_KOLKATA = {
  type: 'bar',
  data: {
    labels: ['JAN','FEB','MAR','APR','MAY','JUN','JUL','AUG','SEP','OCT','NOV','DEC'],
    datasets: [
      { label: 'Temperature', type: 'line', data: [20,23,28,31,32,31,30,29,29,28,24,20], borderColor: '#ef9d6a', backgroundColor: 'rgba(239,157,106,0)', fill: false, borderWidth: 2.5, pointRadius: 0, pointHoverRadius: 6, pointHoverBackgroundColor: '#ef9d6a', pointHoverBorderColor: '#fff', pointHoverBorderWidth: 2, lineTension: .4, yAxisID: 'yT' },
      { label: 'Precipitation', type: 'bar', data: [15,20,35,50,100,260,330,325,295,150,20,10], backgroundColor: 'rgba(69,188,169,0.25)', borderColor: 'rgba(69,188,169,0.9)', borderWidth: 1, hoverBackgroundColor: 'rgba(69,188,169,0.5)', yAxisID: 'yP' }
    ]
  },
  options: {
    responsive: true, maintainAspectRatio: false, animation: { duration: 1200, easing: 'easeOutQuart' },
    title: { display: true, text: 'MONTHLY TEMPERATURE AND PRECIPITATION', fontSize: 12, fontFamily: "'Livvic',sans-serif", fontColor: '#ffffff', padding: 16, fontStyle: '600' },
    legend: { display: false }, tooltips: { enabled: false }, hover: { mode: 'index', intersect: false },
    plugins: { rough: { roughness: 0.8, bowing: 0.5, fillStyle: 'hachure', fillWeight: 1, hachureAngle: -45, hachureGap: 4 } },
    scales: {
      yAxes: [
        { id: 'yP', position: 'left', scaleLabel: { display: true, labelString: 'PRECIPITATION (MM)', fontColor: 'rgba(69,188,169,0.7)', fontFamily: "'Livvic',sans-serif", fontSize: 10 }, ticks: { min: 0, max: 350, stepSize: 50, fontFamily: "'Livvic',sans-serif", fontColor: 'rgba(230,223,206,0.4)', fontSize: 10, padding: 8 }, gridLines: { color: 'rgba(255,255,255,0.03)', zeroLineColor: 'rgba(255,255,255,0.03)', drawBorder: false } },
        { id: 'yT', position: 'right', scaleLabel: { display: true, labelString: 'TEMPERATURE (°C)', fontColor: 'rgba(239,157,106,0.7)', fontFamily: "'Livvic',sans-serif", fontSize: 10 }, ticks: { min: -30, max: 40, stepSize: 10, fontFamily: "'Livvic',sans-serif", fontColor: 'rgba(230,223,206,0.4)', fontSize: 10, padding: 8 }, gridLines: { display: false, drawBorder: false } }
      ],
      xAxes: [{ scaleLabel: { display: true, labelString: 'MONTH', fontColor: 'rgba(255,255,255,0.4)', fontFamily: "'Livvic',sans-serif", fontSize: 10 }, gridLines: { display: false, drawBorder: false }, ticks: { fontFamily: "'Livvic',sans-serif", fontColor: 'rgba(255,255,255,0.6)', fontSize: 10, padding: 6 } }]
    }
  }
}

// Chart 2: Internet Users (Chart.js config)
export const CHART_INTERNET = {
  type: 'line',
  data: {
    labels: ['1999','2001','2003','2005','2007','2009'],
    datasets: [
      { label: 'USA', data: [25.1,40,50,70,73.8,79], borderColor: '#45bca9', backgroundColor: 'rgba(69,188,169,0)', fill: false, borderWidth: 2.5, pointRadius: 5, pointBackgroundColor: '#45bca9', pointBorderColor: '#080b10', pointBorderWidth: 2, pointHoverRadius: 7, pointHoverBackgroundColor: '#fff', pointHoverBorderColor: '#45bca9', lineTension: 0.4 },
      { label: 'Canada', data: [10,27,60,70,80,100], borderColor: '#ef9d6a', backgroundColor: 'rgba(239,157,106,0)', fill: false, borderWidth: 2.5, pointRadius: 5, pointBackgroundColor: '#ef9d6a', pointBorderColor: '#080b10', pointBorderWidth: 2, pointHoverRadius: 7, pointHoverBackgroundColor: '#fff', pointHoverBorderColor: '#ef9d6a', lineTension: 0.4 },
      { label: 'Mexico', data: [5,9,18,25.1,28,36.3], borderColor: '#b48ead', backgroundColor: 'rgba(180,142,173,0)', fill: false, borderWidth: 2.5, pointRadius: 5, pointBackgroundColor: '#b48ead', pointBorderColor: '#080b10', pointBorderWidth: 2, pointHoverRadius: 7, pointHoverBackgroundColor: '#b48ead', lineTension: 0.4 }
    ]
  },
  options: {
    responsive: true, maintainAspectRatio: false, animation: { duration: 1200, easing: 'easeOutQuart' },
    title: { display: true, text: 'INTERNET USERS AS PERCENTAGE OF POPULATION', fontSize: 12, fontFamily: "'Livvic',sans-serif", fontColor: '#ffffff', padding: 16, fontStyle: '600' },
    legend: { display: false }, tooltips: { enabled: false }, hover: { mode: 'index', intersect: false },
    plugins: { rough: { roughness: 0.8, bowing: 0.5, fillStyle: 'hachure', fillWeight: 1, hachureAngle: -45, hachureGap: 4 } },
    scales: {
      yAxes: [{ position: 'left', scaleLabel: { display: true, labelString: 'PERCENTAGE (%)', fontColor: 'rgba(255,255,255,0.6)', fontFamily: "'Livvic',sans-serif", fontSize: 10 }, ticks: { min: 0, max: 100, stepSize: 20, fontFamily: "'Livvic',sans-serif", fontColor: 'rgba(230,223,206,0.4)', fontSize: 10, padding: 8 }, gridLines: { color: 'rgba(255,255,255,0.03)', zeroLineColor: 'rgba(255,255,255,0.03)', drawBorder: false } }],
      xAxes: [{ scaleLabel: { display: true, labelString: 'YEAR', fontColor: 'rgba(255,255,255,0.4)', fontFamily: "'Livvic',sans-serif", fontSize: 10 }, gridLines: { display: false, drawBorder: false }, ticks: { fontFamily: "'Livvic',sans-serif", fontColor: 'rgba(255,255,255,0.6)', fontSize: 10, padding: 6 } }]
    }
  }
}

// The illustration codes for Task 2 are rendered as inline HTML in iframes
// since they use roughjs canvas drawing (not Chart.js)

export const ILLUSTRATION_MEDIA_HTML = `<!-- Media Influence Illustration - rendered in iframe -->`
export const ILLUSTRATION_PRISON_HTML = `<!-- Prison vs Community Service - rendered in iframe -->`
export const ILLUSTRATION_ENVIRONMENT_HTML = `<!-- Environmental Responsibility - rendered in iframe -->`
