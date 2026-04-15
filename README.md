# OpenClaw CardDAV Contacts Plugin

A read-only CardDAV contacts plugin for OpenClaw.

## What it does

This plugin provides raw CardDAV tools for:
- testing a CardDAV connection
- listing available address books
- searching contacts

Current tools:
- `carddav_test_connection`
- `carddav_list_addressbooks`
- `carddav_search_contacts`

The plugin is intentionally technical and read-only.
User-facing workflow, ambiguity handling, and action flows such as "message X" or "call X" belong in the companion skill.

## Scope

Supported today:
- read-only CardDAV access
- provider autodetection
- address book discovery
- normalized contact search
- local `.env`-based configuration for development

Out of scope:
- creating contacts
- updating contacts
- deleting contacts
- write synchronization

## Configuration

The plugin supports these config values:
- `url`
- `username`
- `password`
- `addressbook`
- `provider`

For local development, you can also use a `.env` file.
See `.env.example`.

Typical environment variables:
- `CARDDAV_URL`
- `CARDDAV_USERNAME`
- `CARDDAV_PASSWORD`
- `CARDDAV_ADDRESSBOOK`
- `CARDDAV_PROVIDER`

Do not commit real credentials.

## Installation

Local workspace installation example:

```bash
openclaw plugins install /home/komelt/.openclaw/workspace/plugins/openclaw-carddav-contacts-plugin
```

Then enable it in OpenClaw config if needed.

## Maintainer notes

- Keep the plugin read-only unless write support is explicitly added as a separate feature.
- Keep raw technical capability in the plugin.
- Keep user-facing workflow guidance in the companion skill.
- If plugin behavior changes, update the skill so both stay in sync.

Companion skill path:
- `/home/komelt/.openclaw/workspace/skills/openclaw-carddav-contacts-skill`
