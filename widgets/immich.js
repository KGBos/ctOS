// Immich. The key only needs the "server.statistics" permission.
const WEEK = 7 * 86400e3;

export default {
  every: 300,
  cards: ({ title = 'Photos' }) => [{ id: 'items', title }],
  async load({ json, secret, record }) {
    const s = await json('/api/server/statistics', { headers: { 'x-api-key': await secret('api_key') } });
    const total = s.photos + s.videos;
    const [[since, before]] = record('items', total);
    const added = total - before;
    const note =
      Date.now() - since >= WEEK && added > 0
        ? `${added.toLocaleString('en-US')} added this week`
        : `${s.videos.toLocaleString('en-US')} are videos`;
    return { items: { value: total, digits: 0, note } };
  },
};
