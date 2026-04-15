import fs from 'node:fs';
import dotenv from 'dotenv';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { XMLParser } from 'fast-xml-parser';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ENV_PATH = path.resolve(__dirname, '.env');
dotenv.config({ path: ENV_PATH });

const parser = new XMLParser({ ignoreAttributes: false, attributeNamePrefix: '' });

function getConfig(overrides = {}) {
  return {
    url: overrides.url || process.env.CARDDAV_URL?.trim(),
    username: overrides.username || process.env.CARDDAV_USERNAME?.trim(),
    password: overrides.password || process.env.CARDDAV_PASSWORD,
    addressbook: overrides.addressbook || process.env.CARDDAV_ADDRESSBOOK?.trim() || null,
    provider: overrides.provider || process.env.CARDDAV_PROVIDER?.trim() || null
  };
}

function requireConfig(config) {
  if (!config.url || !config.username || !config.password) {
    throw new Error('Missing CardDAV config: url, username, and password are required');
  }
}

function authHeader(username, password) {
  return `Basic ${Buffer.from(`${username}:${password}`).toString('base64')}`;
}

function ensureUrl(url) {
  if (!/^https?:\/\//i.test(url)) throw new Error('CardDAV URL must start with http:// or https://');
  return url.replace(/\/$/, '');
}

function asArray(value) {
  if (!value) return [];
  return Array.isArray(value) ? value : [value];
}

function firstDefined(...values) {
  return values.find((value) => value !== undefined && value !== null);
}

function getResponses(xml) {
  const multistatus = xml?.['d:multistatus'] || xml?.multistatus || null;
  return asArray(multistatus?.['d:response'] || multistatus?.response);
}

function getProp(entry) {
  const propstats = asArray(entry?.['d:propstat'] || entry?.propstat);
  for (const propstat of propstats) {
    const status = String(firstDefined(propstat?.['d:status'], propstat?.status, '')).toLowerCase();
    if (!status || status.includes(' 200 ')) return firstDefined(propstat?.['d:prop'], propstat?.prop, {});
  }
  return firstDefined(propstats[0]?.['d:prop'], propstats[0]?.prop, {});
}

function absoluteUrl(base, href) {
  try {
    return new URL(href, `${base}/`).toString();
  } catch {
    return href;
  }
}

function unfoldVcardLines(vcard) {
  return String(vcard).replace(/\r\n[ \t]/g, '').replace(/\n[ \t]/g, '').split(/\r?\n/).filter(Boolean);
}

function cleanField(value) {
  if (value === undefined || value === null) return null;
  const cleaned = decodeXmlEntities(String(value)).replace(/\s+/g, ' ').trim();
  return cleaned || null;
}

function parseVcard(vcard) {
  const lines = unfoldVcardLines(vcard);
  const contact = { fullName: null, givenName: null, familyName: null, emails: [], phones: [], organization: null, uid: null };

  for (const line of lines) {
    const i = line.indexOf(':');
    if (i === -1) continue;
    const left = line.slice(0, i);
    const value = line.slice(i + 1).trim();
    const [fieldRaw] = left.split(';');
    const field = fieldRaw.toUpperCase();

    if (field === 'FN') contact.fullName = cleanField(value);
    else if (field === 'N') {
      const [familyName = '', givenName = ''] = value.split(';');
      contact.familyName = cleanField(familyName);
      contact.givenName = cleanField(givenName);
    } else if (field === 'EMAIL' && value) {
      const cleaned = cleanField(value);
      if (cleaned) contact.emails.push(cleaned);
    } else if (field === 'TEL' && value) {
      const cleaned = cleanField(value);
      if (cleaned) contact.phones.push(cleaned);
    } else if (field === 'ORG') contact.organization = cleanField(value);
    else if (field === 'UID') contact.uid = cleanField(value);
  }

  if (!contact.fullName) contact.fullName = [contact.givenName, contact.familyName].filter(Boolean).join(' ') || null;
  contact.emails = [...new Set(contact.emails)];
  contact.phones = [...new Set(contact.phones)];
  return contact;
}

function makeSearchableText(contact) {
  return [contact.fullName, contact.givenName, contact.familyName, contact.organization, ...(contact.emails || []), ...(contact.phones || [])]
    .filter(Boolean)
    .join(' ')
    .toLowerCase();
}

function escapeEnvValue(value) {
  return String(value).replace(/\n/g, '\\n');
}

function persistEnv(updates) {
  const existing = fs.existsSync(ENV_PATH) ? fs.readFileSync(ENV_PATH, 'utf8') : '';
  const lines = existing ? existing.split(/\r?\n/) : [];
  const map = new Map();

  for (const line of lines) {
    const match = line.match(/^([A-Z0-9_]+)=(.*)$/);
    if (match) map.set(match[1], match[2]);
  }

  for (const [key, value] of Object.entries(updates)) {
    if (value !== undefined && value !== null && value !== '') {
      map.set(key, escapeEnvValue(value));
      process.env[key] = String(value);
    }
  }

  const orderedKeys = ['CARDDAV_URL', 'CARDDAV_USERNAME', 'CARDDAV_PASSWORD', 'CARDDAV_ADDRESSBOOK', 'CARDDAV_PROVIDER'];
  const output = [];
  for (const key of orderedKeys) {
    if (map.has(key)) output.push(`${key}=${map.get(key)}`);
  }
  for (const [key, value] of map.entries()) {
    if (!orderedKeys.includes(key)) output.push(`${key}=${value}`);
  }

  fs.writeFileSync(ENV_PATH, `${output.join('\n')}\n`, 'utf8');
}

function decodeXmlEntities(text) {
  return String(text)
    .replace(/&#13;|&#x0D;/gi, '')
    .replace(/&#10;|&#x0A;/gi, '\n')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .trim();
}

function parseSearchResponsesFromXml(xmlText, baseUrl) {
  const responseBlocks = [...String(xmlText).matchAll(/<d:response\b[\s\S]*?<\/d:response>/g)];
  const items = [];

  for (const match of responseBlocks) {
    const block = match[0];
    const hrefMatch = block.match(/<d:href>([\s\S]*?)<\/d:href>/);
    const addressDataMatch = block.match(/<card:address-data[^>]*>([\s\S]*?)<\/card:address-data>/);
    if (!hrefMatch || !addressDataMatch) continue;

    const href = decodeXmlEntities(hrefMatch[1].trim());
    const vcard = decodeXmlEntities(addressDataMatch[1].trim());
    items.push({ href: absoluteUrl(baseUrl, href), vcard });
  }

  return items;
}

async function davRequest(config, url, { method = 'PROPFIND', body, depth = '0', parseXml = true } = {}) {
  requireConfig(config);
  const response = await fetch(url, {
    method,
    headers: {
      Authorization: authHeader(config.username, config.password),
      Depth: depth,
      'Content-Type': 'application/xml; charset=utf-8'
    },
    body,
    redirect: 'follow'
  });

  const text = await response.text();
  if (!response.ok && response.status !== 207) {
    throw new Error(`DAV request failed (${response.status}) for ${url}: ${text.slice(0, 400)}`);
  }

  return { text, xml: parseXml && text ? parser.parse(text) : null, finalUrl: response.url };
}

export async function autodetectProvider(overrides = {}) {
  const config = getConfig(overrides);
  requireConfig(config);
  const normalized = ensureUrl(config.url);
  if (config.provider) return config.provider;
  if (normalized.includes('/remote.php/dav')) {
    persistEnv({ CARDDAV_PROVIDER: 'nextcloud', CARDDAV_URL: normalized });
    return 'nextcloud';
  }

  try {
    const probe = await davRequest(config, normalized, {
      method: 'PROPFIND',
      depth: '0',
      body: `<?xml version="1.0"?><d:propfind xmlns:d="DAV:"><d:prop><d:current-user-principal /><d:displayname /></d:prop></d:propfind>`
    });

    const body = probe.text.toLowerCase();
    const finalUrl = String(probe.finalUrl || '').toLowerCase();
    if (body.includes('nextcloud') || body.includes('/remote.php/dav') || finalUrl.includes('/remote.php/dav')) {
      const detectedUrl = finalUrl.includes('/remote.php/dav') ? probe.finalUrl.replace(/\/$/, '') : normalized;
      persistEnv({ CARDDAV_PROVIDER: 'nextcloud', CARDDAV_URL: detectedUrl });
      return 'nextcloud';
    }
  } catch (error) {
    const nextcloudUrl = `${normalized}/remote.php/dav`;
    try {
      await davRequest(config, nextcloudUrl, {
        method: 'PROPFIND',
        depth: '0',
        body: `<?xml version="1.0"?><d:propfind xmlns:d="DAV:"><d:prop><d:displayname /></d:prop></d:propfind>`
      });
      persistEnv({ CARDDAV_PROVIDER: 'nextcloud', CARDDAV_URL: nextcloudUrl });
      return 'nextcloud';
    } catch {
      if (error) {
      }
    }
  }

  persistEnv({ CARDDAV_PROVIDER: 'generic-carddav', CARDDAV_URL: normalized });
  return 'generic-carddav';
}

export async function listAddressbooks(overrides = {}) {
  const config = getConfig(overrides);
  requireConfig(config);
  const provider = await autodetectProvider(config);
  const normalized = ensureUrl(process.env.CARDDAV_URL || config.url);
  const candidates = [normalized];
  if (provider === 'nextcloud' && !normalized.includes('/remote.php/dav')) candidates.unshift(`${normalized}/remote.php/dav`);
  if (provider === 'nextcloud') candidates.push(`${normalized}/addressbooks/users/${encodeURIComponent(config.username)}/`);

  const found = [];
  for (const candidate of [...new Set(candidates)]) {
    try {
      const response = await davRequest({ ...config, url: normalized }, candidate, {
        method: 'PROPFIND',
        depth: '1',
        body: `<?xml version="1.0"?><d:propfind xmlns:d="DAV:" xmlns:card="urn:ietf:params:xml:ns:carddav"><d:prop><d:displayname /><d:resourcetype /></d:prop></d:propfind>`
      });
      for (const entry of getResponses(response.xml)) {
        const href = firstDefined(entry?.['d:href'], entry?.href, null);
        const prop = getProp(entry);
        const displayName = firstDefined(prop?.['d:displayname'], prop?.displayname, href);
        const resourceType = firstDefined(prop?.['d:resourcetype'], prop?.resourcetype, {});
        if (!JSON.stringify(resourceType).toLowerCase().includes('addressbook')) continue;
        found.push({ href: absoluteUrl(response.finalUrl || candidate, href), displayName });
      }
    } catch {}
  }

  const deduped = [...new Map(found.filter((x) => x?.href).map((x) => [x.href, x])).values()];
  if (deduped[0]?.href) {
    persistEnv({ CARDDAV_ADDRESSBOOK: deduped[0].href, CARDDAV_URL: normalized, CARDDAV_PROVIDER: provider });
  }
  return deduped;
}

export async function testConnection(overrides = {}) {
  const config = getConfig(overrides);
  const provider = await autodetectProvider(config);
  const addressbooks = await listAddressbooks(config);
  return {
    provider,
    cachedUrl: process.env.CARDDAV_URL || config.url,
    cachedAddressbook: process.env.CARDDAV_ADDRESSBOOK || null,
    addressbooksFound: addressbooks.length,
    addressbooks
  };
}

export async function searchContacts(query, overrides = {}) {
  if (!query) throw new Error('Missing search query');
  const config = getConfig(overrides);
  requireConfig(config);
  if (!config.addressbook && !process.env.CARDDAV_ADDRESSBOOK) {
    throw new Error('Missing addressbook. Provide addressbook in plugin config or .env');
  }

  const addressbook = config.addressbook || process.env.CARDDAV_ADDRESSBOOK;
  const response = await davRequest(config, addressbook, {
    method: 'REPORT',
    depth: '1',
    parseXml: false,
    body: `<?xml version="1.0" encoding="UTF-8"?><card:addressbook-query xmlns:d="DAV:" xmlns:card="urn:ietf:params:xml:ns:carddav"><d:prop><d:getetag /><card:address-data /></d:prop></card:addressbook-query>`
  });

  const q = query.toLowerCase();
  const matches = [];
  for (const item of parseSearchResponsesFromXml(response.text, response.finalUrl || addressbook)) {
    const contact = parseVcard(item.vcard);
    if (!makeSearchableText(contact).includes(q)) continue;
    matches.push({ href: item.href, ...contact });
  }
  return matches;
}
