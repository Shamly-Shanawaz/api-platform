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
 * Control plane keys (docs/administer/control-plane-keys.md). An organization admin
 * creates a key here and gives it to a control plane (an AI Control Plane, a Platform
 * API), which sends it as `Authorization: SharedKey <key>`. The key decides the
 * organization those calls act in. The raw key is returned once, by create; the
 * portal keeps only its hash.
 */

const crypto = require('crypto');
const controlPlaneKeyDao = require('../dao/controlPlaneKeyDao');
const { ControlPlaneKeyDTO } = require('../dto/controlPlaneKeyDto');
const userIdpReferenceDao = require('../dao/userIdpReferenceDao');
const { NotFoundError } = require('../utils/errors/customErrors');
const constants = require('../utils/constants');
const util = require('../utils/util');
const logger = require('../config/logger');
const { logUserAction } = require('../middlewares/auditLogger');

const MAX_DISPLAY_NAME_LENGTH = 255;

// Enough for one key per control plane, plus one more for each during a rotation.
const MAX_KEYS_PER_ORG = 50;

/**
 * A new raw key: 32 random bytes as 64 lowercase hex characters, the same shape as the
 * instance key in config.toml, so control planes accept either.
 */
function generateKey() {
    return crypto.randomBytes(32).toString('hex');
}

async function toDto(row) {
    const [audit] = await userIdpReferenceDao.buildListAuditFields([row]);
    return new ControlPlaneKeyDTO(row, audit);
}

const createControlPlaneKey = async (req, res) => {
    try {
        const orgId = req.orgId;
        const body = (req.body && typeof req.body === 'object' && !Array.isArray(req.body)) ? req.body : {};
        const displayName = typeof body.displayName === 'string' ? body.displayName.trim() : '';
        if (!displayName) {
            return util.sendError(res, 400, 'displayName is required.');
        }
        if (displayName.length > MAX_DISPLAY_NAME_LENGTH) {
            return util.sendError(res, 400, `displayName must be at most ${MAX_DISPLAY_NAME_LENGTH} characters.`);
        }
        const existing = await controlPlaneKeyDao.list(orgId);
        if (existing.length >= MAX_KEYS_PER_ORG) {
            return util.sendError(res, 409,
                `This organization already has ${MAX_KEYS_PER_ORG} control plane keys. Delete one you no longer use first.`);
        }

        const rawKey = generateKey();
        const row = await controlPlaneKeyDao.create(orgId, { displayName, rawKey }, util.resolveActor(req));
        logUserAction('CONTROL_PLANE_KEY_CREATED', req, {
            orgId, keyId: row.uuid, resourceUuid: row.uuid, resourceType: 'control_plane_key',
        });
        const dto = await toDto(row);
        // The only time the raw key leaves the portal.
        return res.status(201).json({ ...dto, key: rawKey });
    } catch (error) {
        logger.error(constants.ERROR_MESSAGE.CONTROL_PLANE_KEY_CREATE_ERROR, { error: error.message });
        return util.sendError(res, 500, constants.ERROR_MESSAGE.CONTROL_PLANE_KEY_CREATE_ERROR);
    }
};

const getControlPlaneKeys = async (req, res) => {
    try {
        const rows = await controlPlaneKeyDao.list(req.orgId);
        const audits = await userIdpReferenceDao.buildListAuditFields(rows);
        const dtos = rows.map((row, i) => new ControlPlaneKeyDTO(row, audits[i]));
        return res.status(200).json(util.toPaginatedList(dtos, req));
    } catch (error) {
        logger.error(constants.ERROR_MESSAGE.CONTROL_PLANE_KEY_RETRIEVE_ERROR, { error: error.message });
        return util.sendError(res, 500, constants.ERROR_MESSAGE.CONTROL_PLANE_KEY_RETRIEVE_ERROR);
    }
};

const deleteControlPlaneKey = async (req, res) => {
    try {
        const orgId = req.orgId;
        const keyId = req.params.controlPlaneKeyId;
        await controlPlaneKeyDao.delete(orgId, keyId);
        logUserAction('CONTROL_PLANE_KEY_DELETED', req, {
            orgId, keyId, resourceUuid: keyId, resourceType: 'control_plane_key',
        });
        return res.status(204).send();
    } catch (error) {
        if (error instanceof NotFoundError) {
            return util.sendError(res, 404, constants.ERROR_MESSAGE.CONTROL_PLANE_KEY_NOT_FOUND);
        }
        logger.error(constants.ERROR_MESSAGE.CONTROL_PLANE_KEY_DELETE_ERROR, { error: error.message });
        return util.sendError(res, 500, constants.ERROR_MESSAGE.CONTROL_PLANE_KEY_DELETE_ERROR);
    }
};

module.exports = {
    createControlPlaneKey,
    getControlPlaneKeys,
    deleteControlPlaneKey,
    generateKey,
    MAX_KEYS_PER_ORG,
};
