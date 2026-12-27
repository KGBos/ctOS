// Beszel. Shows one machine's memory and one of its disks.
//   system: the machine's name in Beszel
//   disk:   part of an extra disk's name, or leave it out for the main disk
const find = (map, name) => Object.entries(map ?? {}).find(([k]) => k.toLowerCase().includes(name))?.[1];
const capital = (s) => (s ? s[0].toUpperCase() + s.slice(1) : '');
const pct = (value, note) => ({ value, unit: '%', digits: 0, meter: value, note });

export default {
  every: 60,
  cards: ({ system = 'server', disk }) => [
    { id: 'memory', title: `${capital(system)} memory` },
    { id: 'storage', title: `${capital(disk ?? system)} storage` },
  ],
  async load({ json, secret, memory, options: { system = 'server', disk } }) {
    const identity = await secret('username');
    const password = await secret('password');
    const systems = async () => {
      memory.token ??= (await json('/api/collections/_superusers/auth-with-password', { body: { identity, password } })).token;
      const { items } = await json('/api/collections/systems/records?perPage=100', { headers: { authorization: `Bearer ${memory.token}` } });
      // An expired sign-in gets an empty list, not an error.
      if (!items.length) throw Object.assign(new Error('returned no machines'), { status: 401 });
      return items;
    };
    const items = await systems().catch((err) => {
      if (err.status !== 401 && err.status !== 403) throw err;
      memory.token = undefined;
      return systems();
    });
    const machine = items.find((s) => s.name.toLowerCase() === system.toLowerCase());
    if (!machine) throw new Error(`has no machine named ${system}`);
    if (machine.status !== 'up') throw new Error(`says ${system} is ${machine.status}`);
    const { mp, cpu, dp, efs } = machine.info;
    const used = disk ? find(efs, disk.toLowerCase()) : dp;
    return {
      memory: pct(mp, `CPU at ${Math.round(cpu)}%`),
      storage: used === undefined ? { value: null, note: `Beszel isn’t watching ${disk}` } : pct(used, `${Math.round(100 - used)}% free`),
    };
  },
};
