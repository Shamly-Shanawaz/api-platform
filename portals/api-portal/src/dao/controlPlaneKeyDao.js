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
 * Control plane keys: shared keys an organization's admin creates for the control
 * planes that publish into that organization. Only the SHA-256 hex of each key is
 * stored, so a database leak does not leak usable keys; a lost key is replaced by
 * creating a new one and deleting the old one.
 */

const crypto = require('crypto');
const db = require('../db/driver');
const { NotFoundError } = require('../utils/errors/customErrors');
const { getPortalId } = require('../utils/orgContext');

const TABLE = 'control_plane_keys';

// How often a key's last_used_at is refreshed. Every control-plane call is
// authenticated, so writing on each one would turn reads into writes.
const LAST_USED_REFRESH_MS = 5 * 60 * 1000;

/** SHA-256 of the raw key, lowercase hex: the only form of a key the portal keeps. */
function hashKey(rawKey) {
    return crypto.createHash('sha256').update(String(rawKey), 'utf8').digest('hex');
}

/**
 * A timestamp column as an ISO-8601 UTC string. Postgres and SQL Server return Date
 * objects; SQLite returns its CURRENT_TIMESTAMP text form ("YYYY-MM-DD HH:MM:SS", UTC).
 */
function toIso(value) {
    if (value === null || value === undefined) return null;
    if (value instanceof Date) return value.toISOString();
    const text = String(value);
    const parsed = new Date(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}/.test(text) ? `${text.replace(' ', 'T')}Z` : text);
    return Number.isNaN(parsed.getTime()) ? null : parsed.toISOString();
}

function toKey(row) {
    if (!row) return row;
    return {
        ...row,
        created_at: toIso(row.created_at),
        last_used_at: toIso(row.last_used_at),
    };
}

/**
 * Store a new key for an organization. The caller generates the raw key and shows it
 * once; only its hash and last four characters are written here.
 */
const create = async (orgId, { displayName, rawKey }, createdBy) => {
    const uuid = crypto.randomUUID();
    const keyHash = hashKey(rawKey);
    const keyHint = String(rawKey).slice(-4);
    await db.execute(
        `INSERT INTO ${TABLE} (uuid, org_uuid, portal_id, display_name, key_hash, key_hint, created_by)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
        [uuid, orgId, getPortalId(), displayName, keyHash, keyHint, createdBy]
    );
    return get(orgId, uuid);
};

/** Every key of an organization, oldest first. */
const list = async (orgId) => {
    const rows = await db.query(
        `SELECT uuid, org_uuid, display_name, key_hint, last_used_at, created_by, created_at
           FROM ${TABLE} WHERE org_uuid = ? AND portal_id = ? ORDER BY created_at, uuid`,
        [orgId, getPortalId()]
    );
    return rows.map(toKey);
};

/** One key of an organization; a key of another organization is not found. */
const get = async (orgId, keyId) => {
    const row = await db.queryOne(
        `SELECT uuid, org_uuid, display_name, key_hint, last_used_at, created_by, created_at
           FROM ${TABLE} WHERE uuid = ? AND org_uuid = ? AND portal_id = ?`,
        [keyId, orgId, getPortalId()]
    );
    if (!row) throw new NotFoundError('Control plane key not found');
    return toKey(row);
};

/** Delete (revoke) a key of an organization. */
const deleteKey = async (orgId, keyId) => {
    const { rowCount } = await db.execute(
        `DELETE FROM ${TABLE} WHERE uuid = ? AND org_uuid = ? AND portal_id = ?`,
        [keyId, orgId, getPortalId()]
    );
    if (rowCount < 1) throw new NotFoundError('Control plane key not found');
    return rowCount;
};

/**
 * The key a raw value belongs to, in this portal, or null. Looked up by hash, so the
 * raw value is never compared or stored.
 */
const findByRawKey = async (rawKey) => {
    if (!rawKey) return null;
    const row = await db.queryOne(
        `SELECT uuid, org_uuid, display_name, key_hint, last_used_at, created_by, created_at
           FROM ${TABLE} WHERE key_hash = ? AND portal_id = ?`,
        [hashKey(rawKey), getPortalId()]
    );
    return row ? toKey(row) : null;
};

/**
 * Record that a key was used, at most once per LAST_USED_REFRESH_MS. Best effort: the
 * caller does not wait for it, and a failure only leaves the timestamp older.
 */
const touchLastUsed = async (key, now = Date.now()) => {
    const last = key.last_used_at ? Date.parse(key.last_used_at) : NaN;
    if (!Number.isNaN(last) && now - last < LAST_USED_REFRESH_MS) return false;
    await db.execute(
        `UPDATE ${TABLE} SET last_used_at = ? WHERE uuid = ? AND portal_id = ?`,
        [new Date(now), key.uuid, getPortalId()]
    );
    return true;
};

module.exports = {
    hashKey,
    create,
    list,
    get,
    delete: deleteKey,
    findByRawKey,
    touchLastUsed,
    LAST_USED_REFRESH_MS,
};
