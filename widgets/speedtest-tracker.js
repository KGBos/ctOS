// Speedtest Tracker. This address needs no key and returns only the latest test,
// so ctOS keeps its own record to draw the last day.
const DAY = 86400e3;

export default {
  every: 300,
  cards: ({ title = 'Internet download' }) => [{ id: 'download', title, wide: true }],
  async load({ json, record }) {
    const { data } = await json('/api/speedtest/latest');
    if (data.failed || data.download == null) {
      return { download: { value: null, note: 'The last speed test failed' } };
    }
    const parsed = Date.parse(data.created_at);
    const at = Number.isFinite(parsed) ? parsed : Date.now();
    const points = record('download', data.download, { now: at, every: 1, keep: DAY + 3600e3 });
    return {
      download: {
        value: data.download,
        unit: 'Mbps',
        digits: 0,
        note: `${Math.round(data.upload)} Mbps up, ${Math.round(data.ping)} ms ping`,
        series: points,
      },
    };
  },
};
