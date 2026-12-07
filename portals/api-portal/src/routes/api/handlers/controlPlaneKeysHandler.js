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

/*
 * Tag: Control Plane Keys
 */
const controlPlaneKeyService = require('../../../services/controlPlaneKeyService');
const { compose } = require('./compose');
const { requireCsrfForMutatingApi } = require('../../../middlewares/csrfProtection');
const { SHARED_KEY_AUTH_MODE } = require('../../../middlewares/sharedKeyAuth');
const util = require('../../../utils/util');

/*
 * Keys are managed by people, never by a key: a SharedKey caller (the instance key or a
 * control plane key) is refused here whatever the scope check says, so a leaked key can't
 * mint itself a replacement that outlives its revocation (scope checks are skipped when
 * auth.authorization.enabled is false).
 */
function refuseSharedKeyCaller(req, res, next) {
    if (req.auth?.mode === SHARED_KEY_AUTH_MODE) {
        return util.sendError(res, 403, 'Control plane keys can only be managed by an organization admin.');
    }
    return next();
}

/*
 * The mirror image: only a control plane (a SharedKey caller, with a Portal Access
 * Key or the instance key) may check its connection. A browser session or OAuth token is a
 * person, not a control plane, and gets 403.
 */
function requireSharedKeyCaller(req, res, next) {
    if (req.auth?.mode !== SHARED_KEY_AUTH_MODE) {
        return util.sendError(res, 403, 'Only a control plane (SharedKey) caller may call this operation.');
    }
    return next();
}

module.exports = {
    checkControlPlaneConnection: compose(requireSharedKeyCaller, controlPlaneKeyService.checkControlPlaneConnection),
    createControlPlaneKeyGroup: compose(refuseSharedKeyCaller, requireCsrfForMutatingApi,
        controlPlaneKeyService.createControlPlaneKeyGroup),
    getControlPlaneKeyGroups: compose(refuseSharedKeyCaller, controlPlaneKeyService.getControlPlaneKeyGroups),
    getControlPlaneKeyGroup: compose(refuseSharedKeyCaller, controlPlaneKeyService.getControlPlaneKeyGroup),
    deleteControlPlaneKeyGroup: compose(refuseSharedKeyCaller, requireCsrfForMutatingApi,
        controlPlaneKeyService.deleteControlPlaneKeyGroup),
    addControlPlaneKey: compose(refuseSharedKeyCaller, requireCsrfForMutatingApi, controlPlaneKeyService.addControlPlaneKey),
    deleteControlPlaneKey: compose(refuseSharedKeyCaller, requireCsrfForMutatingApi,
        controlPlaneKeyService.deleteControlPlaneKey),
    refuseSharedKeyCaller,
    requireSharedKeyCaller,
};
