# Control plane keys

A control plane publishes into the portal: the Platform API publishes APIs and MCP servers, and an AI
Control Plane publishes its MCP servers. It calls the portal with a shared key in the `Authorization`
header:

```
Authorization: SharedKey <key>
```

The portal accepts two kinds of shared key:

| Key | Made by | Lands in | Use it for |
|---|---|---|---|
| **Control plane key** | An organization's admin, on **Settings → Control Plane Keys** | That organization | Any portal, and the only way to publish into an organization other than `organization.handle` on a multi-organization portal |
| **Instance key** | The operator, as a hash in `config.toml` (`[api_portal.internal_auth] hash`) | `organization.handle` | A single-organization portal set up before control plane keys existed |

A control plane key decides the organization by itself: the portal looks the key up and acts in the
organization it belongs to. No header or body field can move the call to another organization, so a
key holder can only ever publish into the organization whose admin gave out the key.

## Give a control plane a key

1. Sign in to the portal as an admin of the organization the control plane should publish into.
2. Open **Settings → Control Plane Keys** and choose **Create key**.
3. Name the key after the control plane that will use it (for example, `AI Control Plane (production)`)
   and choose **Create key**.
4. Copy the key. It is shown once: the portal keeps only its SHA-256 hash and can't show it again.
5. In the control plane, add the portal with its URL and paste the key.

Give each control plane its own key. Then you can see which one called last (**Last used**) and
cut one off without touching the others.

## Replace or revoke a key

Keys don't expire. To replace one, create a new key, enter it in the control plane, then delete the old
key. To cut a control plane off, delete its key: calls with it are refused (`401`) from then on. What it
already published stays in the portal.

An organization can have up to 50 control plane keys.

## What a control plane key can do

The operations the `control-plane-system` role grants in `role-to-scope-mapping.yaml`: what the
instance key can do (its `platform-api-system` role), plus agents. That is publishing APIs, MCP servers
and agents and their content, subscription plans and meters, and registering its own webhook
subscriber. Agents need `agents` in `[api_portal.artifacts] enabled_types`. A key can't create or
delete control plane keys, or do anything else an admin does. The instance key does not get the agent
scopes.

Changes a control plane makes with its key are not sent back to it as `subscription_plan.*` or
`meter.*` webhook events, the same as for the instance key.

## REST API

Admins (scope `dp:control_plane_key:manage`, granted to `dp_admin` / `ap_admin`) manage keys through:

| Method and path | Does |
|---|---|
| `POST /control-plane-keys` with `{"displayName": "..."}` | Creates a key. The response has the raw key as `key`; this is the only time it is returned |
| `GET /control-plane-keys` | Lists the organization's keys: name, last four characters (`keyHint`), created, last used. Never the key |
| `DELETE /control-plane-keys/{controlPlaneKeyId}` | Deletes (revokes) a key |

The keys are stored in the `control_plane_keys` table: the key's SHA-256 hex (`key_hash`), its last four
characters (`key_hint`), the organization, who created it and when, and when it was last used (updated
at most every five minutes).
