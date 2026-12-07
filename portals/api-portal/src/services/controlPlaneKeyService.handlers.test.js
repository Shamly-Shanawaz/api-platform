/*
 * Copyright (c) 2026, WSO2 LLC. (http://www.wso2.com) All Rights Reserved.
 *
 * WSO2 LLC. licenses this file to you under the Apache License,
 * Version 2.0 (the "License"); you may not use this file except
 * in compliance with the License.
 * You may obtain a copy of the License at
 *
 * http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing,
 * software distributed under the License is distributed on an
 * "AS IS" BASIS, WITHOUT WARRANTIES OR CONDITIONS OF ANY
 * KIND, either express or implied. See the License for the
 * specific language governing permissions and limitations
 * under the License.
 */

'use strict';

/*
 * End-to-end tests for control plane keys, against a real database: the admin
 * handlers (create, list, get, rotate, remove a key, delete a group), the key lookup that SharedKey calls fall back to,
 * and the auth middleware that turns a key into an organization.
 *
 * Same harness as keyManagerService.handlers.test.js: a throwaway sqlite file built
 * from the shipped schema, driven through one child process so that later calls see
 * what earlier ones did. Each test asserts one step of that run.
 */

const test = require('node:test');
const assert = require('node:assert');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const PROJECT_ROOT = path.join(__dirname, '..', '..');
const SCHEMA = path.join(PROJECT_ROOT, 'database', 'schema.sqlite.sql');
const SHIPPED_MAPPING_PATH = path.join(PROJECT_ROOT, 'resources', 'role-to-scope-mapping.yaml');
const MOD = (rel) => JSON.stringify(path.join(PROJECT_ROOT, 'src', rel));

const ORG_A = 'org-uuid-a';
const ORG_B = 'org-uuid-b';
const ADMIN = 'admin-1';
const INSTANCE_RAW = 'instance-key-for-control-plane-key-tests-xxxxxxxxxxxxxxxxxxxx';
const INSTANCE_HASH = crypto.createHash('sha256').update(INSTANCE_RAW, 'utf8').digest('hex');

let tmpDir;
test.after(() => {
    if (tmpDir) fs.rmSync(tmpDir, { recursive: true, force: true });
});

const CONFIG = (dbFile) => `
[api_portal.security]
encryption_key = "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef"
session_secret = "fedcba9876543210fedcba9876543210fedcba9876543210fedcba9876543210"

[api_portal.organization]
handle = "default"
portal_id = "test-portal"

[api_portal.database]
type = "sqlite"
path = ${JSON.stringify(dbFile)}

[api_portal.internal_auth]
hash = "${INSTANCE_HASH}"

[api_portal.auth.claim_mappings]
roles = "roles"

[api_portal.auth.authorization]
mode = "role"
role_to_scope_mapping = ${JSON.stringify(SHIPPED_MAPPING_PATH)}
`;

const PROBE = `
const svc = require(${MOD('services/controlPlaneKeyService.js')});
const dao = require(${MOD('dao/controlPlaneKeyDao.js')});
const db = require(${MOD('db/driver.js')});
const { authResolver, OAuth2Security } = require(${MOD('middlewares/authMiddleware.js')});
const out = {};

function call(fn, req) {
    return new Promise((resolve) => {
        const res = {
            statusCode: 200,
            status(c) { this.statusCode = c; return this; },
            json(b) { resolve({ status: this.statusCode, body: b }); return this; },
            send(b) { resolve({ status: this.statusCode, body: b === undefined ? null : b }); return this; },
        };
        Promise.resolve(fn(req, res)).catch((e) => resolve({ status: 'THREW', body: String(e && e.message) }));
    });
}

const as = (orgId, extra) => Object.assign(
    { orgId, auth: { userId: ${JSON.stringify(ADMIN)} }, user: { sub: ${JSON.stringify(ADMIN)} }, query: {}, params: {}, body: {} },
    extra || {}
);

// Runs authResolver on a request with the given Authorization header.
function resolve(authorization, headers) {
    const req = { headers: Object.assign({ authorization }, headers || {}) };
    return new Promise((done) => {
        authResolver(req, {}, (err) => done({
            status: err ? err.status : 200,
            orgId: req.orgId || null,
            mode: req.auth ? req.auth.mode : null,
            keyId: req.auth ? (req.auth.controlPlaneKeyId || null) : null,
            req,
        }));
    });
}

async function allowed(req, scopes) {
    try { await OAuth2Security(req, scopes); return true; } catch (e) { return e.status || 'error'; }
}

(async () => {
    const A = ${JSON.stringify(ORG_A)};
    const B = ${JSON.stringify(ORG_B)};
    const gid = (r) => r.body.id;

    // --- create ---------------------------------------------------------------
    out.createdA = await call(svc.createControlPlaneKeyGroup, as(A, { body: { displayName: '  AI Control Plane  ' } }));
    out.createdA2 = await call(svc.createControlPlaneKeyGroup, as(A, { body: { displayName: 'Second CP' } }));
    out.createdB = await call(svc.createControlPlaneKeyGroup, as(B, { body: { displayName: 'Other org CP' } }));
    out.noName = await call(svc.createControlPlaneKeyGroup, as(A, { body: { displayName: '   ' } }));
    out.longName = await call(svc.createControlPlaneKeyGroup, as(A, { body: { displayName: 'x'.repeat(256) } }));

    // What is stored: the hash, never the key.
    const rawA = out.createdA.body.key;
    out.storedA = await db.queryOne('SELECT * FROM control_plane_keys WHERE uuid = ?', [out.createdA.body.keyId]);
    out.expectedHashA = dao.hashKey(rawA);
    out.rawInAnyColumn = Object.values(out.storedA).some((v) => String(v).includes(rawA));

    // --- list / get -----------------------------------------------------------
    out.listA = await call(svc.getControlPlaneKeyGroups, as(A));
    out.listB = await call(svc.getControlPlaneKeyGroups, as(B));
    out.getA = await call(svc.getControlPlaneKeyGroup, as(A, { params: { controlPlaneKeyGroupId: gid(out.createdA) } }));
    out.getAFromB = await call(svc.getControlPlaneKeyGroup, as(B, { params: { controlPlaneKeyGroupId: gid(out.createdA) } }));

    // --- lookup + auth ----------------------------------------------------------
    out.lookupA = await dao.findByRawKey(rawA);
    out.lookupUnknown = await dao.findByRawKey('f'.repeat(64));

    const authA = await resolve('SharedKey ' + rawA);
    out.authA = { status: authA.status, orgId: authA.orgId, mode: authA.mode, keyId: authA.keyId,
        groupId: authA.req.auth ? authA.req.auth.controlPlaneKeyGroupId : null };
    out.authAPublish = await allowed(authA.req, ['dp:mcp_server:manage']);
    out.authAAgents = await allowed(authA.req, ['dp:agent:manage']);
    out.authAManageKeys = await allowed(authA.req, ['dp:control_plane_key:create', 'dp:control_plane_key:manage']);

    {
        // A key never manages keys, even where the scope check would let it through.
        const handler = require(${MOD('routes/api/handlers/controlPlaneKeysHandler.js')});
        const asKey = as(A, { auth: { mode: 'shared-key' } });
        out.keyCallerList = await call(handler.getControlPlaneKeyGroups, asKey);
        out.adminCallerList = await call(handler.getControlPlaneKeyGroups, as(A));
    }
    // This harness runs single-organization (the pinned org is A): a key made in B
    // earlier, while multi-organization was on, must not reach B now.
    const authBSingleOrg = await resolve('SharedKey ' + out.createdB.body.key);
    out.authBSingleOrg = { status: authBSingleOrg.status, orgId: authBSingleOrg.orgId };
    {
        const { config } = require(${MOD('config/configLoader.js')});
        const saved = { multi: config.multiOrganization, auth: config.auth };
        config.multiOrganization = { ...(config.multiOrganization || {}), enabled: true };
        config.auth = { ...(config.auth || {}), mode: 'idp' };
        try {
            const authB = await resolve('SharedKey ' + out.createdB.body.key);
            out.authB = { status: authB.status, orgId: authB.orgId };
        } finally {
            config.multiOrganization = saved.multi;
            config.auth = saved.auth;
        }
    }

    // The organization header cannot move a control plane key to another organization.
    const authAWithHeader = await resolve('SharedKey ' + rawA, { organization: 'some-other-org' });
    out.authAWithHeader = { status: authAWithHeader.status, orgId: authAWithHeader.orgId };

    const authUnknown = await resolve('SharedKey ' + 'e'.repeat(64));
    out.authUnknown = { status: authUnknown.status, orgId: authUnknown.orgId };

    // The instance key in config.toml still works, in the configured organization.
    const authInstance = await resolve('SharedKey ${INSTANCE_RAW}');
    out.authInstance = { status: authInstance.status, mode: authInstance.mode, keyId: authInstance.keyId };
    out.authInstanceAgents = await allowed(authInstance.req, ['dp:agent:manage']);

    // --- connection check (GET /control-plane/connection) --------------------------
    {
        const handler = require(${MOD('routes/api/handlers/controlPlaneKeysHandler.js')});
        out.connScopeKey = await allowed(authA.req, ['dp:control_plane:read']);
        out.connScopeInstance = await allowed(authInstance.req, ['dp:control_plane:read']);
        out.connKey = await call(handler.checkControlPlaneConnection, authA.req);
        out.connInstance = await call(handler.checkControlPlaneConnection, authInstance.req);
        // A person (browser session or OAuth token) is not a control plane.
        out.connPerson = await call(handler.checkControlPlaneConnection, as(A));
    }

    // last_used_at is written by the first use (in the background) and not rewritten right after.
    await new Promise((r) => setTimeout(r, 200));
    out.lastUsedAfterAuth = (await dao.getKey(A, out.createdA.body.keyId)).last_used_at;
    out.touchAgain = await dao.touchLastUsed(await dao.getKey(A, out.createdA.body.keyId));

    // --- rotate -----------------------------------------------------------------
    const pA = { params: { controlPlaneKeyGroupId: gid(out.createdA) } };
    out.rotateFromOtherOrg = await call(svc.addControlPlaneKey, as(B, pA));
    out.rotated = await call(svc.addControlPlaneKey, as(A, pA));
    out.rotateThird = await call(svc.addControlPlaneKey, as(A, pA));
    const rawA2 = out.rotated.body.key;
    const authOld = await resolve('SharedKey ' + rawA);
    const authNew = await resolve('SharedKey ' + rawA2);
    out.bothWork = { old: [authOld.status, authOld.orgId], new: [authNew.status, authNew.orgId, authNew.keyId] };

    // Remove the old key: from another org (404), unknown key (404), then for real.
    const oldKey = { controlPlaneKeyGroupId: gid(out.createdA), controlPlaneKeyId: out.createdA.body.keyId };
    out.removeFromOtherOrg = await call(svc.deleteControlPlaneKey, as(B, { params: oldKey }));
    out.removeUnknown = await call(svc.deleteControlPlaneKey, as(A, { params: { ...oldKey, controlPlaneKeyId: 'nope' } }));
    // A key of another group of the same org is not this group's key.
    out.removeOtherGroupsKey = await call(svc.deleteControlPlaneKey, as(A, { params: {
        controlPlaneKeyGroupId: gid(out.createdA), controlPlaneKeyId: out.createdA2.body.keyId } }));
    out.removeOld = await call(svc.deleteControlPlaneKey, as(A, { params: oldKey }));
    const authOldAfter = await resolve('SharedKey ' + rawA);
    const authNewAfter = await resolve('SharedKey ' + rawA2);
    out.afterRemove = { old: authOldAfter.status, new: [authNewAfter.status, authNewAfter.orgId] };
    out.removeLast = await call(svc.deleteControlPlaneKey, as(A, { params: {
        controlPlaneKeyGroupId: gid(out.createdA), controlPlaneKeyId: out.rotated.body.keyId } }));
    out.groupAfterRotation = (await call(svc.getControlPlaneKeyGroup, as(A, pA))).body;

    // --- delete group -------------------------------------------------------------
    out.deleteFromOtherOrg = await call(svc.deleteControlPlaneKeyGroup, as(B, pA));
    out.deleteA = await call(svc.deleteControlPlaneKeyGroup, as(A, pA));
    out.deleteAgain = await call(svc.deleteControlPlaneKeyGroup, as(A, pA));
    const authAfterDelete = await resolve('SharedKey ' + rawA2);
    out.authAfterDelete = { status: authAfterDelete.status, orgId: authAfterDelete.orgId };
    out.keysLeftForA = (await db.queryOne('SELECT COUNT(*) AS n FROM control_plane_keys WHERE group_uuid = ?', [gid(out.createdA)])).n;
    const authA2 = await resolve('SharedKey ' + out.createdA2.body.key);
    out.authA2AfterDelete = { status: authA2.status, orgId: authA2.orgId };

    // --- limit ------------------------------------------------------------------
    for (let i = 0; i < svc.MAX_GROUPS_PER_ORG; i++) {
        await call(svc.createControlPlaneKeyGroup, as(B, { body: { displayName: 'bulk ' + i } }));
    }
    out.overLimit = await call(svc.createControlPlaneKeyGroup, as(B, { body: { displayName: 'one too many' } }));
    out.countB = await dao.countGroups(B);
    out.max = svc.MAX_GROUPS_PER_ORG;

    process.stdout.write('\\nPROBE_JSON:' + JSON.stringify(out) + '\\n');
    process.exit(0);
})();
`;

let _results;
function results() {
    if (_results) return _results;
    tmpDir = tmpDir || fs.mkdtempSync(path.join(os.tmpdir(), 'ap-cpk-'));
    const dbFile = path.join(tmpDir, 'portal.db');

    const seed = path.join(tmpDir, 'seed.js');
    fs.writeFileSync(seed, `
        const fs = require('fs');
        const Database = require('node:sqlite').DatabaseSync;
        const db = new Database(${JSON.stringify(dbFile)});
        db.exec(fs.readFileSync(${JSON.stringify(SCHEMA)}, 'utf8'));
        const ins = db.prepare(\`INSERT INTO organizations
            (uuid, portal_id, display_name, handle, idp_ref_id, configuration, created_by, updated_by)
            VALUES (?,?,?,?,?,?,?,?)\`);
        ins.run(${JSON.stringify(ORG_A)}, 'test-portal', 'Default', 'default', 'idp-a', '{}', 'test', 'test');
        ins.run(${JSON.stringify(ORG_B)}, 'test-portal', 'Acme', 'acme', 'idp-b', '{}', 'test', 'test');
    `);
    const seeded = spawnSync(process.execPath, [seed], { cwd: PROJECT_ROOT, encoding: 'utf8' });
    assert.equal(seeded.status, 0, `seeding failed: ${seeded.stderr}`);

    const cfgFile = path.join(tmpDir, 'config.toml');
    fs.writeFileSync(cfgFile, CONFIG(dbFile));
    const runner = path.join(tmpDir, 'probe.js');
    fs.writeFileSync(runner, PROBE);

    const run = spawnSync(process.execPath, [runner, '--config', cfgFile], {
        cwd: PROJECT_ROOT,
        encoding: 'utf8',
        env: { PATH: process.env.PATH, HOME: process.env.HOME },
    });
    assert.equal(run.status, 0, `probe failed: ${run.stderr}\n${run.stdout}`);
    const line = run.stdout.split('\n').find((l) => l.startsWith('PROBE_JSON:'));
    assert.ok(line, `no PROBE_JSON in stdout: ${run.stdout}\n${run.stderr}`);
    _results = JSON.parse(line.slice('PROBE_JSON:'.length));
    return _results;
}

// ---------------------------------------------------------------------------
// create
// ---------------------------------------------------------------------------

test('createControlPlaneKeyGroup answers 201 with the group, its first key and the raw key, once', () => {
    const r = results().createdA;
    assert.equal(r.status, 201);
    assert.match(r.body.key, /^[0-9a-f]{64}$/);
    assert.equal(r.body.displayName, 'AI Control Plane', 'name is trimmed');
    assert.equal(r.body.orgId, ORG_A);
    assert.equal(r.body.keys.length, 1);
    assert.equal(r.body.keys[0].id, r.body.keyId);
    assert.equal(r.body.keys[0].keyHint, r.body.key.slice(-4));
    assert.equal(r.body.keys[0].lastUsedAt, null);
    // Who made each key is part of the reply, as a display name (auditable).
    assert.equal(typeof r.body.keys[0].createdBy, 'string');
    assert.ok(r.body.createdAt);
});

test('createControlPlaneKeyGroup makes a different key every time', () => {
    const { createdA, createdA2, createdB } = results();
    assert.equal(new Set([createdA.body.key, createdA2.body.key, createdB.body.key]).size, 3);
});

test('createControlPlaneKeyGroup stores only the hash of the key', () => {
    const { storedA, expectedHashA, rawInAnyColumn } = results();
    assert.equal(storedA.key_hash, expectedHashA);
    assert.equal(rawInAnyColumn, false);
});

test('createControlPlaneKeyGroup refuses a missing or too long name with 400', () => {
    assert.equal(results().noName.status, 400);
    assert.equal(results().longName.status, 400);
});

test('createControlPlaneKeyGroup refuses more than the per-organization limit with 409', () => {
    const { overLimit, countB, max } = results();
    assert.equal(overLimit.status, 409);
    assert.equal(countB, max);
});

// ---------------------------------------------------------------------------
// list / get
// ---------------------------------------------------------------------------

test('getControlPlaneKeyGroups lists only the organization\'s own groups, without the key', () => {
    const { listA, listB, createdA, createdA2, createdB } = results();
    assert.equal(listA.status, 200);
    assert.deepEqual(listA.body.list.map((g) => g.id).sort(), [createdA.body.id, createdA2.body.id].sort());
    assert.deepEqual(listB.body.list.map((g) => g.id), [createdB.body.id]);
    for (const g of [...listA.body.list, ...listB.body.list]) {
        assert.equal(g.key, undefined);
        for (const k of g.keys) {
            assert.equal(k.key, undefined);
            assert.equal(k.keyHash, undefined);
            assert.equal(k.key_hash, undefined);
        }
    }
});

test('getControlPlaneKeyGroup returns the group in its organization, 404 elsewhere', () => {
    const { getA, getAFromB, createdA } = results();
    assert.equal(getA.status, 200);
    assert.equal(getA.body.id, createdA.body.id);
    assert.equal(getA.body.keys.length, 1);
    assert.equal(getAFromB.status, 404);
});

// ---------------------------------------------------------------------------
// auth
// ---------------------------------------------------------------------------

test('a control plane key authenticates into its own organization only', () => {
    const { authA, authB, createdA } = results();
    assert.deepEqual(authA, { status: 200, orgId: ORG_A, mode: 'shared-key', keyId: createdA.body.keyId, groupId: createdA.body.id });
    assert.deepEqual(authB, { status: 200, orgId: ORG_B });
});

test('a SharedKey caller is refused key management with 403; an admin is not', () => {
    assert.equal(results().keyCallerList.status, 403);
    assert.equal(results().adminCallerList.status, 200);
});

test('with multi-organization off, a key of another organization is refused with 401', () => {
    // Positive control: the same key reaches its organization while multi-organization is on (test above).
    assert.deepEqual(results().authBSingleOrg, { status: 401, orgId: null });
});

test('the organization header does not move a control plane key to another organization', () => {
    assert.deepEqual(results().authAWithHeader, { status: 200, orgId: ORG_A });
});

test('a control plane key may publish but not manage control plane keys', () => {
    assert.equal(results().authAPublish, true);
    assert.equal(results().authAManageKeys, 403);
});

test('a control plane key may publish agents; the instance key may not', () => {
    // control-plane-system adds the agent scopes to what platform-api-system grants.
    assert.equal(results().authAAgents, true);
    assert.equal(results().authInstanceAgents, 403);
});

test('GET /control-plane/connection answers 204, with no body, to both kinds of SharedKey caller', () => {
    const { connScopeKey, connScopeInstance, connKey, connInstance } = results();
    assert.equal(connScopeKey, true);
    assert.equal(connScopeInstance, true);
    assert.deepEqual(connKey, { status: 204, body: null });
    assert.deepEqual(connInstance, { status: 204, body: null });
});

test('GET /control-plane/connection refuses a caller that is not a control plane with 403', () => {
    assert.equal(results().connPerson.status, 403);
});

test('an unknown key is refused with 401', () => {
    assert.deepEqual(results().authUnknown, { status: 401, orgId: null });
    assert.equal(results().lookupUnknown, null);
});

test('the instance key from config.toml still authenticates', () => {
    assert.deepEqual(results().authInstance, { status: 200, mode: 'shared-key', keyId: null });
});

test('using a key records when it was last used, at most once per interval', () => {
    const { lastUsedAfterAuth, touchAgain } = results();
    assert.ok(lastUsedAfterAuth, 'last_used_at set after a call');
    assert.ok(!Number.isNaN(Date.parse(lastUsedAfterAuth)));
    assert.equal(touchAgain, false, 'not rewritten within the refresh interval');
});

// ---------------------------------------------------------------------------
// rotate
// ---------------------------------------------------------------------------

test('addControlPlaneKey adds a second key, shown once; a third is refused with 409', () => {
    const { rotated, rotateThird, createdA } = results();
    assert.equal(rotated.status, 201);
    assert.match(rotated.body.key, /^[0-9a-f]{64}$/);
    assert.notEqual(rotated.body.key, createdA.body.key);
    // Newest first: the rotation's key, then the original.
    assert.deepEqual(rotated.body.keys.map((k) => k.id), [rotated.body.keyId, createdA.body.keyId]);
    assert.equal(rotateThird.status, 409);
});

test('addControlPlaneKey cannot add to another organization\'s group', () => {
    assert.equal(results().rotateFromOtherOrg.status, 404);
});

test('during a rotation both keys of a group work, in the same organization', () => {
    const { bothWork, rotated } = results();
    assert.deepEqual(bothWork, { old: [200, ORG_A], new: [200, ORG_A, rotated.body.keyId] });
});

test('deleteControlPlaneKey refuses another organization, an unknown key and another group\'s key with 404', () => {
    assert.equal(results().removeFromOtherOrg.status, 404);
    assert.equal(results().removeUnknown.status, 404);
    assert.equal(results().removeOtherGroupsKey.status, 404);
});

test('removing the old key revokes it; the new key keeps working', () => {
    const { removeOld, afterRemove } = results();
    assert.equal(removeOld.status, 204);
    assert.deepEqual(afterRemove, { old: 401, new: [200, ORG_A] });
});

test('a group\'s last key cannot be removed (409)', () => {
    const { removeLast, groupAfterRotation, rotated } = results();
    assert.equal(removeLast.status, 409);
    assert.deepEqual(groupAfterRotation.keys.map((k) => k.id), [rotated.body.keyId]);
});

// ---------------------------------------------------------------------------
// delete group
// ---------------------------------------------------------------------------

test('deleteControlPlaneKeyGroup cannot delete another organization\'s group', () => {
    assert.equal(results().deleteFromOtherOrg.status, 404);
});

test('deleteControlPlaneKeyGroup answers 204, then 404', () => {
    assert.equal(results().deleteA.status, 204);
    assert.equal(results().deleteAgain.status, 404);
});

test('deleting a group revokes its keys; the organization\'s other groups keep working', () => {
    assert.deepEqual(results().authAfterDelete, { status: 401, orgId: null });
    assert.equal(Number(results().keysLeftForA), 0);
    assert.deepEqual(results().authA2AfterDelete, { status: 200, orgId: ORG_A });
});
