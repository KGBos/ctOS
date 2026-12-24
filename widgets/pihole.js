// Pi-hole v6. The key is an app password; each sign-in uses one of a limited
// number of sessions, so the session is kept and reused.
export default {
  every: 60,
  cards: ({ title = 'DNS blocked' }) => [{ id: 'blocked', title }],
  async load({ json, secret, memory }) {
    const password = await secret('api_key');
    const summary = async () => {
      memory.sid ??= (await json('/api/auth', { body: { password } })).session.sid;
      return json('/api/stats/summary', { headers: { 'X-FTL-SID': memory.sid } });
    };
    const { queries } = await summary().catch((err) => {
      if (err.status !== 401 && err.status !== 403) throw err;
      memory.sid = undefined; // The session ran out. Sign in once more.
      return summary();
    });
    return {
      blocked: { value: queries.percent_blocked, unit: '%', digits: 1, note: `${queries.blocked.toLocaleString('en-US')} in 24 hours` },
    };
  },
};
