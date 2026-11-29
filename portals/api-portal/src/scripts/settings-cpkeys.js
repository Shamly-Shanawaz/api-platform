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

/* Settings → Control Plane Keys: create (key shown once), list, delete. */
(function () {
  var bindFormValidity = window.bindFormValidity || function () { return function () {}; };
  function el(id) { return document.getElementById(id); }
  if (!el('cfg-cpkeys')) return;

  /* Times arrive as ISO strings; show them in the viewer's locale. */
  document.querySelectorAll('.cfg-cpkey-ts').forEach(function (node) {
    var d = new Date(node.dataset.ts);
    if (!isNaN(d.getTime())) { node.textContent = d.toLocaleString(); node.title = node.dataset.ts; }
  });

  function show(id) { el(id).style.display = 'flex'; }
  function hide(id) { el(id).style.display = 'none'; }

  /* ── create ── */
  var syncSave = bindFormValidity(el('cfg-cpkey-modal-save'), ['cpkey-name'], function () {
    return el('cpkey-name').value.trim() !== '';
  });
  function openCreate() { el('cpkey-name').value = ''; syncSave(); show('cfg-cpkey-modal'); el('cpkey-name').focus(); }
  el('cfg-add-cpkey-btn').addEventListener('click', openCreate);
  el('cfg-cpkey-modal-close').addEventListener('click', function () { hide('cfg-cpkey-modal'); });
  el('cfg-cpkey-modal-cancel').addEventListener('click', function () { hide('cfg-cpkey-modal'); });
  el('cfg-cpkey-modal').addEventListener('click', function (e) { if (e.target === this) hide('cfg-cpkey-modal'); });
  el('cpkey-name').addEventListener('keydown', function (e) { if (e.key === 'Enter') el('cfg-cpkey-modal-save').click(); });

  el('cfg-cpkey-modal-save').addEventListener('click', async function () {
    var name = el('cpkey-name').value.trim();
    if (!name) { await showAlert('Name is required.', 'error'); return; }
    await withButtonBusy(this, 'Creating…', async function () {
      try {
        var res = await fetch(window.apiPortalApi.root('/control-plane-keys'), {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': window.apiPortalApi.csrfToken() },
          body: JSON.stringify({ displayName: name }),
        });
        var body = await res.json().catch(function () { return {}; });
        if (!res.ok) {
          await showAlert('Failed: ' + (body.message || body.description || res.statusText), 'error');
          return;
        }
        hide('cfg-cpkey-modal');
        el('cpkey-created-name').textContent = body.displayName || name;
        el('cpkey-value').value = body.key || '';
        show('cfg-cpkey-created-modal');
        el('cpkey-value').select();
      } catch (e) { await showAlert('Error: ' + e.message, 'error'); }
    });
  });

  /* ── show once: copy, then close (the page reloads to list the new key) ── */
  el('cfg-cpkey-copy').addEventListener('click', function () {
    var input = el('cpkey-value');
    var label = this.querySelector('span');
    function copied() { label.textContent = 'Copied'; setTimeout(function () { label.textContent = 'Copy'; }, 1600); }
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(input.value).then(copied, function () { input.select(); document.execCommand('copy'); copied(); });
      } else { input.select(); document.execCommand('copy'); copied(); }
    } catch (e) { input.select(); }
  });
  el('cfg-cpkey-created-done').addEventListener('click', function () {
    el('cpkey-value').value = '';
    hide('cfg-cpkey-created-modal');
    window.location.hash = 'cfg-cpkeys';
    window.location.reload();
  });

  /* ── delete ── */
  var pendingDelId = null;
  document.addEventListener('click', function (e) {
    var btn = e.target.closest('.cfg-cpkey-delete-btn');
    if (!btn) return;
    pendingDelId = btn.dataset.id;
    el('cfg-del-cpkey-name-txt').textContent = btn.dataset.name || 'this key';
    show('cfg-delete-cpkey-modal');
  });
  el('cfg-del-cpkey-cancel').addEventListener('click', function () { hide('cfg-delete-cpkey-modal'); pendingDelId = null; });
  el('cfg-delete-cpkey-modal').addEventListener('click', function (e) { if (e.target === this) { hide('cfg-delete-cpkey-modal'); pendingDelId = null; } });
  el('cfg-del-cpkey-confirm').addEventListener('click', function () {
    if (!pendingDelId) return;
    withButtonBusy(this, 'Deleting…', async function () {
      try {
        var res = await fetch(window.apiPortalApi.root('/control-plane-keys/' + encodeURIComponent(pendingDelId)), {
          method: 'DELETE',
          headers: { 'X-CSRF-Token': window.apiPortalApi.csrfToken() },
        });
        if (res.ok || res.status === 204) {
          await showAlert('Key deleted.', 'success');
          window.location.hash = 'cfg-cpkeys';
          window.location.reload();
          return;
        }
        var err = await res.json().catch(function () { return {}; });
        await showAlert('Delete failed: ' + (err.message || err.description || res.statusText), 'error');
      } catch (e) { await showAlert('Error: ' + e.message, 'error'); }
      hide('cfg-delete-cpkey-modal');
      pendingDelId = null;
    });
  });
}());
