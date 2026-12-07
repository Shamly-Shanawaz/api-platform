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

/* Settings → Portal Access Keys (control plane key groups): create (key shown once),
   rotate (add a second key, shown once), remove one key, delete a group. */
(function () {
  var bindFormValidity = window.bindFormValidity || function () { return function () {}; };
  function el(id) { return document.getElementById(id); }
  if (!el('cfg-cpkeys')) return;

  var BASE = '/control-plane-key-groups';

  /* Times arrive as ISO strings; show them in the viewer's locale. */
  var DATE_FORMAT = { dateStyle: 'medium', timeStyle: 'short' };
  document.querySelectorAll('.cfg-cpkey-ts').forEach(function (node) {
    var d = new Date(node.dataset.ts);
    if (!isNaN(d.getTime())) { node.textContent = d.toLocaleString(undefined, DATE_FORMAT); node.title = node.dataset.ts; }
    node.style.whiteSpace = 'nowrap';
  });

  function show(id) { el(id).style.display = 'flex'; }
  function hide(id) { el(id).style.display = 'none'; }
  function reloadPanel() { window.location.hash = 'cfg-cpkeys'; window.location.reload(); }

  function api(method, path, body) {
    var headers = { 'X-CSRF-Token': window.apiPortalApi.csrfToken() };
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    return fetch(window.apiPortalApi.root(BASE + path), {
      method: method, headers: headers, body: body === undefined ? undefined : JSON.stringify(body),
    });
  }
  async function failMessage(res) {
    var err = await res.json().catch(function () { return {}; });
    return err.message || err.description || res.statusText;
  }

  /* Show a new raw key once. mode: 'create' | 'rotate'. */
  function showKey(name, key, mode) {
    el('cpkey-created-name').textContent = name;
    el('cpkey-value').value = key || '';
    el('cpkey-created-next-create').style.display = mode === 'rotate' ? 'none' : '';
    el('cpkey-created-next-rotate').style.display = mode === 'rotate' ? '' : 'none';
    show('cfg-cpkey-created-modal');
    el('cpkey-value').select();
  }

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
        var res = await api('POST', '', { displayName: name });
        if (!res.ok) { await showAlert('Failed: ' + await failMessage(res), 'error'); return; }
        var body = await res.json().catch(function () { return {}; });
        hide('cfg-cpkey-modal');
        showKey(body.displayName || name, body.key, 'create');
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
    reloadPanel();
  });

  /* ── rotate: add a second key ── */
  var pendingRotate = null;
  el('cfg-rot-cpkey-cancel').addEventListener('click', function () { hide('cfg-rotate-cpkey-modal'); pendingRotate = null; });
  el('cfg-rotate-cpkey-modal').addEventListener('click', function (e) { if (e.target === this) { hide('cfg-rotate-cpkey-modal'); pendingRotate = null; } });
  el('cfg-rot-cpkey-confirm').addEventListener('click', function () {
    if (!pendingRotate) return;
    var target = pendingRotate;
    withButtonBusy(this, 'Adding…', async function () {
      try {
        var res = await api('POST', '/' + encodeURIComponent(target.id) + '/keys');
        hide('cfg-rotate-cpkey-modal');
        pendingRotate = null;
        if (!res.ok) { await showAlert('Rotate failed: ' + await failMessage(res), 'error'); return; }
        var body = await res.json().catch(function () { return {}; });
        showKey(body.displayName || target.name, body.key, 'rotate');
      } catch (e) { await showAlert('Error: ' + e.message, 'error'); }
    });
  });

  /* ── remove one key ── */
  var pendingRemove = null;
  el('cfg-rem-cpkey-cancel').addEventListener('click', function () { hide('cfg-remove-cpkey-modal'); pendingRemove = null; });
  el('cfg-remove-cpkey-modal').addEventListener('click', function (e) { if (e.target === this) { hide('cfg-remove-cpkey-modal'); pendingRemove = null; } });
  el('cfg-rem-cpkey-confirm').addEventListener('click', function () {
    if (!pendingRemove) return;
    var target = pendingRemove;
    withButtonBusy(this, 'Removing…', async function () {
      try {
        var res = await api('DELETE', '/' + encodeURIComponent(target.group) + '/keys/' + encodeURIComponent(target.id));
        if (res.ok || res.status === 204) { await showAlert('Key removed.', 'success'); reloadPanel(); return; }
        await showAlert('Remove failed: ' + await failMessage(res), 'error');
      } catch (e) { await showAlert('Error: ' + e.message, 'error'); }
      hide('cfg-remove-cpkey-modal');
      pendingRemove = null;
    });
  });

  /* ── delete a group ── */
  var pendingDelId = null;
  el('cfg-del-cpkey-cancel').addEventListener('click', function () { hide('cfg-delete-cpkey-modal'); pendingDelId = null; });
  el('cfg-delete-cpkey-modal').addEventListener('click', function (e) { if (e.target === this) { hide('cfg-delete-cpkey-modal'); pendingDelId = null; } });
  el('cfg-del-cpkey-confirm').addEventListener('click', function () {
    if (!pendingDelId) return;
    withButtonBusy(this, 'Deleting…', async function () {
      try {
        var res = await api('DELETE', '/' + encodeURIComponent(pendingDelId));
        if (res.ok || res.status === 204) { await showAlert('Key deleted.', 'success'); reloadPanel(); return; }
        await showAlert('Delete failed: ' + await failMessage(res), 'error');
      } catch (e) { await showAlert('Error: ' + e.message, 'error'); }
      hide('cfg-delete-cpkey-modal');
      pendingDelId = null;
    });
  });

  /* ── details: a row opens its key's dialog ── */
  var groups = [];
  try { groups = JSON.parse((el('cfg-cpkeys-data') || {}).textContent || '[]') || []; } catch (e) { groups = []; }
  var current = null;

  function fmt(ts) {
    if (!ts) return null;
    var d = new Date(ts);
    return isNaN(d.getTime()) ? String(ts) : d.toLocaleString(undefined, DATE_FORMAT);
  }
  function cell(text, opts) {
    var td = document.createElement('td');
    td.style.whiteSpace = 'nowrap';
    td.style.fontSize = '.813rem';
    if (opts && opts.muted) { td.style.color = '#637282'; td.style.fontSize = '.813rem'; }
    if (opts && opts.mono) {
      var chip = document.createElement('span');
      chip.className = 'cfg-name-chip cfg-form-input--mono';
      chip.textContent = text;
      td.appendChild(chip);
    } else {
      td.textContent = text;
    }
    return td;
  }

  function openDetail(id) {
    current = groups.find(function (g) { return g.id === id; });
    if (!current) return;
    el('cfg-cpkey-detail-title').textContent = current.displayName;
    el('cfg-cpkey-detail-meta').textContent =
      'Created by ' + (current.createdBy || 'unknown') + ' on ' + (fmt(current.createdAt) || 'an unknown date') + '.';
    var tbody = el('cfg-cpkey-detail-keys');
    tbody.textContent = '';
    var two = current.keys.length > 1;
    current.keys.forEach(function (k) {
      var tr = document.createElement('tr');
      tr.appendChild(cell('••••' + k.keyHint, { mono: true }));
      tr.appendChild(cell(k.createdBy || 'unknown'));
      tr.appendChild(cell(fmt(k.createdAt) || ''));
      tr.appendChild(k.lastUsedAt ? cell(fmt(k.lastUsedAt)) : cell('Never', { muted: true }));
      var actions = document.createElement('td');
      if (two) {
        var b = document.createElement('button');
        b.type = 'button';
        b.className = 'cfg-btn-secondary';
        b.style.cssText = 'padding:2px 10px;font-size:.75rem;';
        b.textContent = 'Remove';
        b.addEventListener('click', function () {
          pendingRemove = { group: current.id, id: k.id };
          el('cfg-rem-cpkey-hint-txt').textContent = '••••' + k.keyHint;
          el('cfg-rem-cpkey-name-txt').textContent = current.displayName;
          hide('cfg-cpkey-detail-modal');
          show('cfg-remove-cpkey-modal');
        });
        actions.appendChild(b);
      }
      tr.appendChild(actions);
      tbody.appendChild(tr);
    });
    el('cfg-cpkey-detail-rotating').style.display = two ? '' : 'none';
    el('cfg-cpkey-detail-rotate').style.display = two ? 'none' : '';
    show('cfg-cpkey-detail-modal');
  }

  el('cfg-cpkey-detail-close').addEventListener('click', function () { hide('cfg-cpkey-detail-modal'); });
  el('cfg-cpkey-detail-modal').addEventListener('click', function (e) { if (e.target === this) hide('cfg-cpkey-detail-modal'); });
  el('cfg-cpkey-detail-rotate').addEventListener('click', function () {
    if (!current) return;
    pendingRotate = { id: current.id, name: current.displayName };
    el('cfg-rot-cpkey-name-txt').textContent = current.displayName;
    hide('cfg-cpkey-detail-modal');
    show('cfg-rotate-cpkey-modal');
  });
  el('cfg-cpkey-detail-delete').addEventListener('click', function () {
    if (!current) return;
    pendingDelId = current.id;
    el('cfg-del-cpkey-name-txt').textContent = current.displayName;
    hide('cfg-cpkey-detail-modal');
    show('cfg-delete-cpkey-modal');
  });

  document.querySelectorAll('.cfg-cpkey-row').forEach(function (row) {
    row.addEventListener('click', function () { openDetail(row.dataset.id); });
    row.addEventListener('keydown', function (e) {
      if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openDetail(row.dataset.id); }
    });
  });
}());
