import { Type } from '@sinclair/typebox';
import { definePluginEntry } from 'openclaw/plugin-sdk/plugin-entry';
import { listAddressbooks, searchContacts, testConnection } from './carddav.js';

const configProperties = {
  url: Type.Optional(Type.String()),
  username: Type.Optional(Type.String()),
  password: Type.Optional(Type.String()),
  addressbook: Type.Optional(Type.String()),
  provider: Type.Optional(Type.String())
};

const ConfigSchema = Type.Object(configProperties);
const SearchContactsSchema = Type.Object({
  ...configProperties,
  query: Type.String()
});

function text(value) {
  return { content: [{ type: 'text', text: JSON.stringify(value, null, 2) }] };
}

export default definePluginEntry({
  id: 'carddav-contacts',
  name: 'CardDAV Contacts',
  description: 'Read-only CardDAV contacts plugin with connection test, address book listing, and contact search.',
  register(api) {
    api.registerTool({
      name: 'carddav_test_connection',
      description: 'Test a read-only CardDAV connection and list discovered address books.',
      parameters: ConfigSchema,
      async execute(_id, params) {
        return text(await testConnection(params || {}));
      }
    });

    api.registerTool({
      name: 'carddav_list_addressbooks',
      description: 'List available CardDAV address books for the configured account.',
      parameters: ConfigSchema,
      async execute(_id, params) {
        return text(await listAddressbooks(params || {}));
      }
    });

    api.registerTool({
      name: 'carddav_search_contacts',
      description: 'Search read-only CardDAV contacts by name, email, or phone.',
      parameters: SearchContactsSchema,
      async execute(_id, params) {
        return text(await searchContacts(params.query, params || {}));
      }
    });
  }
});
