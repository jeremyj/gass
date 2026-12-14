'use strict';

// MUST be first: patch require cache before loading app
const { setupTestDb } = require('../helpers/setup-test-db');
setupTestDb();

const { setupTestApp } = require('../helpers/setup-app');
const request = require('supertest');

let app;

beforeAll(() => {
  ({ app } = setupTestApp());
});

describe('GET /api/auth/config', () => {
  afterEach(() => { delete process.env.OIDC_ISSUER; });

  it('gives no recovery link without OIDC', async () => {
    const res = await request(app).get('/api/auth/config');
    expect(res.body).toEqual({ oidcEnabled: false, recoveryUrl: null });
  });

  it('points the recovery link at the Authentik recovery flow of the issuer host', async () => {
    process.env.OIDC_ISSUER = 'https://auth.example.org/application/o/gass/';
    const res = await request(app).get('/api/auth/config');
    expect(res.body).toEqual({ oidcEnabled: true, recoveryUrl: 'https://auth.example.org/if/flow/default-recovery-flow/' });
  });
});
