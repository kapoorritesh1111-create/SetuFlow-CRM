// Offline provisioning fixture. The real server action receives this adapter
// instead of an admin client, so there are no hosted account or database writes.
export const templateOrganizationId = 'template-org';
export const clientOrganizationId = 'fictional-client-org';

export function provisioningFixture() {
  const templateMarket = { organization_id: templateOrganizationId, name: 'Local', market_code: 'LOC', sort_order: 1 };
  const exportMarket = { organization_id: templateOrganizationId, name: 'Export', market_code: 'EXP', sort_order: 2 };
  const sourceCountries = Array.from({ length: 195 }, (_, index) => ({
    organization_id: templateOrganizationId, name: `Country ${index + 1}`,
    market: [
      { name: ' local ' }, // The joined market may be an object or an array.
      [{ name: 'A source region without a target market' }],
      [{ name: exportMarket.name }],
      null,
    ][index % 4],
    // Equal ranks are valid in distinct source markets. Collapsing markets
    // must allocate distinct sequential ranks in the resolved target market.
    sort_order: Math.floor(index / 4) + 1,
  }));
  const tables = new Map([
    ['markets', [templateMarket, exportMarket]],
    ['countries', sourceCountries],
    ['organizations', [{ id: clientOrganizationId, slug: 'fictional' }]],
  ]);
  let insertedId = 0;

  const admin = {
    from(table) {
      if (!tables.has(table)) tables.set(table, []);
      const rows = tables.get(table);
      const filters = [];
      let write = null, orderBy = null, max = Infinity, countOnly = false;
      let selectSingle = false;
      const query = {
        eq(key, value) { filters.push((row) => row[key] === value); return this; },
        ilike(key, value) { filters.push((row) => String(row[key]).toLowerCase() === value.toLowerCase()); return this; },
        in(key, values) { filters.push((row) => values.includes(row[key])); return this; },
        select(_keys, options) { countOnly = !!options?.head; return this; },
        order(key, { ascending = true } = {}) { orderBy = [key, ascending]; return this; },
        limit(value) { max = value; return this; },
        maybeSingle() { selectSingle = true; return this; },
        insert(values) { write = { op: 'insert', values }; return this; },
        upsert(values, { onConflict }) { write = { op: 'upsert', values, onConflict }; return this; },
        throwOnError() { return this; },
        then(resolve, reject) {
          return Promise.resolve().then(() => {
            let result = rows.filter((row) => filters.every((filter) => filter(row)));
            if (write) {
              const input = Array.isArray(write.values) ? write.values : [write.values];
              result = input.map((value) => {
                const existing = write.op === 'upsert' && rows.find((row) => (
                  write.onConflict.split(',').every((key) => row[key] === value[key])
                ));
                if (existing) return Object.assign(existing, value);
                if (table === 'countries' && rows.some((row) =>
                  row.market_id === value.market_id && row.sort_order === value.sort_order
                )) throw new Error('duplicate country sort order in target market');
                const row = { id: `fixture-row-${++insertedId}`, ...value };
                rows.push(row);
                return row;
              });
            } else if (orderBy) {
              const [key, ascending] = orderBy;
              result.sort((a, b) => (a[key] < b[key] ? -1 : a[key] > b[key] ? 1 : 0) * (ascending ? 1 : -1));
            }
            return { count: result.length, data: countOnly ? null : selectSingle ? result[0] ?? null : result.slice(0, max), error: null };
          }).then(resolve, reject);
        },
      };
      return query;
    },
  };

  const input = {
    admin,
    platformOrganizationId: templateOrganizationId,
    actorMembershipId: 'fixture-owner-membership',
    actorUserId: 'fixture-owner',
    request: {
      id: 'fixture-request',
      company_name: 'Fictional Packaging',
      company_slug: 'fictional',
      primary_admin_email: ' Owner@Example.test ',
      requested_plan: 'professional',
      is_trial_request: false,
    },
  };

  return { tables, input };
}
