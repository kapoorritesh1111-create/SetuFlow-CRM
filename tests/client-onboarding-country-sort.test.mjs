import assert from 'node:assert/strict';
import { test } from 'node:test';
import { require as requireTs } from 'tsx/cjs/api';
import { clientOrganizationId, provisioningFixture } from './helpers/onboarding-provisioning-fixture.mjs';

const { provisionWorkspaceFromOnboardingRequest } = requireTs('../src/features/client-onboarding/server/provisioning.ts', import.meta.url);

test('client onboarding country seed uses unique sequential fallback-market ordering', async () => {
  const { tables, input } = provisioningFixture();
  const result = await provisionWorkspaceFromOnboardingRequest(input);
  assert.equal(result.countriesSeeded, 195);

  const markets = tables.get('markets').filter((market) => market.organization_id === clientOrganizationId);
  const local = markets.find((market) => market.name === 'Local');
  const exportMarket = markets.find((market) => market.name === 'Export');
  assert.ok(local && exportMarket);

  const countries = tables.get('countries').filter((country) => country.organization_id === clientOrganizationId);
  assert.equal(countries.length, 195);
  for (const [market, expectedSize] of [[local, 146], [exportMarket, 49]]) {
    const group = countries.filter((country) => country.market_id === market.id);
    assert.equal(group.length, expectedSize);
    assert.deepEqual(group.map((country) => country.sort_order), Array.from({ length: expectedSize }, (_, index) => index + 1));
  }
  assert.deepEqual(countries.slice(0, 4).map((country) => [country.name, country.market_id, country.sort_order]), [
    ['Country 1', local.id, 1],
    ['Country 2', local.id, 2],
    ['Country 3', exportMarket.id, 1],
    ['Country 4', local.id, 3],
  ]);
});
