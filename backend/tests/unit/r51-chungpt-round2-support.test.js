import { it, expect } from '@jest/globals';
import { validateChat, validateDirectory } from '../../src/validators/storefront-support.validator.js';

const invalid = expect.objectContaining({ status: 422, code: 'VALIDATION_FAILED' });
const directory = (contacts = {}, branches = []) => ({ expectedVersion: 0, contacts, branches });
const branch = (name = 'Central shop', address = 'Example street 1') => ({ name, address });
const rejectDirectory = body => expect(() => validateDirectory(body)).toThrow(invalid);

// UC-99, R3 section III.2.3.1: a question of at most 500 characters.
it('R51-C222-01-UTCID01 trims a question and defaults AI consent to false', () => {
  expect(validateChat({ message: '  Where is the shop?  ' })).toEqual({
    message: 'Where is the shop?', previousTopic: undefined, useAi: false
  });
});
it('R51-C222-01-UTCID02 accepts explicit AI consent and a previous topic', () => {
  expect(validateChat({ message: 'Where?', previousTopic: 'shop-address', useAi: true }))
    .toEqual({ message: 'Where?', previousTopic: 'shop-address', useAi: true });
});
it('R51-C222-01-UTCID03 rejects an empty or whitespace-only question', () => {
  for (const message of ['', '  ']) expect(() => validateChat({ message })).toThrow(invalid);
});
it('R51-C222-01-UTCID04 accepts a one-character question', () => {
  expect(validateChat({ message: '?' }).message).toBe('?');
});
it('R51-C222-01-UTCID05 accepts exactly 500 characters', () => {
  expect(validateChat({ message: 'a'.repeat(500) }).message.length).toBe(500);
});
it('R51-C222-01-UTCID06 rejects 501 characters', () => {
  expect(() => validateChat({ message: 'a'.repeat(501) })).toThrow(invalid);
});
it('R51-C222-01-UTCID07 rejects non-boolean consent', () => {
  expect(() => validateChat({ message: 'Help', useAi: 'true' })).toThrow(invalid);
});
it('R51-C222-01-UTCID08 rejects malformed request bodies', () => {
  for (const body of [null, [], { message: 1 }, { message: 'Help', extra: true }]) {
    expect(() => validateChat(body)).toThrow(invalid);
  }
});

// UC-100, R3 section III.2.3.3: optional contacts, trusted links, 12 shops.
it('R51-C222-02-UTCID01 accepts a complete directory', () => {
  const actual = validateDirectory(directory({ phone: '+84912345678', email: 'help@example.test',
    zalo: 'https://zalo.me/pawworld' }, [{ ...branch(), hours: '08:00-18:00',
    mapUrl: 'https://www.google.com/maps/place/example' }]));
  expect(actual).toMatchObject({ expectedVersion: 0,
    contacts: { phone: '+84912345678', email: 'help@example.test', zalo: 'https://zalo.me/pawworld' },
    branches: [{ ...branch(), hours: '08:00-18:00', mapUrl: 'https://www.google.com/maps/place/example' }] });
});
it('R51-C222-02-UTCID02 permits empty optional contacts and zero branches', () => {
  expect(validateDirectory(directory())).toMatchObject({ contacts: { phone: '', email: '' }, branches: [] });
});
it('R51-C222-02-UTCID03 rejects invalid phone and email', () => {
  rejectDirectory(directory({ phone: 'abc' }));
  rejectDirectory(directory({ email: 'bad-email' }));
});
it('R51-C222-02-UTCID04 accepts 8 and 15 digit phone boundaries', () => {
  for (const phone of ['12345678', '123456789012345']) {
    expect(validateDirectory(directory({ phone })).contacts.phone).toBe(phone);
  }
});
it('R51-C222-02-UTCID05 rejects 7 and 16 digit phones', () => {
  for (const phone of ['1234567', '1234567890123456']) rejectDirectory(directory({ phone }));
});
it('R51-C222-02-UTCID06 accepts 18 character formatted phone', () => {
  const phone = '+123 456 789012345';
  expect(phone.length).toBe(18);
  expect(validateDirectory(directory({ phone })).contacts.phone).toBe(phone);
});
it('R51-C222-02-UTCID07 rejects phone exceeding 18 characters', () => {
  rejectDirectory(directory({ phone: '+123 456 7890 12345' }));
});
it('R51-C222-02-UTCID08 accepts email of 120 characters', () => {
  const email = 'a'.repeat(107) + '@example.test';
  expect(email.length).toBe(120);
  expect(validateDirectory(directory({ email })).contacts.email).toBe(email);
});
it('R51-C222-02-UTCID09 rejects email of 121 characters', () => {
  rejectDirectory(directory({ email: 'a'.repeat(108) + '@example.test' }));
});
it('R51-C222-02-UTCID10 rejects non-HTTPS, root and untrusted platform URLs', () => {
  for (const zalo of ['http://zalo.me/example', 'https://zalo.me/', 'https://zalo.me.example.test/x']) {
    rejectDirectory(directory({ zalo }));
  }
});
it('R51-C222-02-UTCID11 accepts a trusted URL of 300 characters', () => {
  const prefix = 'https://zalo.me/';
  const zalo = prefix + 'a'.repeat(300 - prefix.length);
  expect(validateDirectory(directory({ zalo })).contacts.zalo).toBe(zalo);
});
it('R51-C222-02-UTCID12 rejects a trusted URL of 301 characters', () => {
  const prefix = 'https://zalo.me/';
  rejectDirectory(directory({ zalo: prefix + 'a'.repeat(301 - prefix.length) }));
});
it('R51-C222-02-UTCID13 accepts exactly 12 distinct branches', () => {
  const branches = Array.from({ length: 12 }, (_, i) => branch('Shop ' + i));
  expect(validateDirectory(directory({}, branches)).branches).toHaveLength(12);
});
it('R51-C222-02-UTCID14 rejects 13 branches', () => {
  rejectDirectory(directory({}, Array.from({ length: 13 }, (_, i) => branch('Shop ' + i))));
});
it('R51-C222-02-UTCID15 rejects blank required name or address', () => {
  rejectDirectory(directory({}, [branch(' ', 'Address')]));
  rejectDirectory(directory({}, [branch('Shop', ' ')]));
});
it('R51-C222-02-UTCID16 rejects duplicate branch names ignoring case', () => {
  rejectDirectory(directory({}, [branch('Shop'), branch('shop')]));
});
it('R51-C222-02-UTCID17 accepts branch name 100, address 240 and hours 120 characters', () => {
  const b = { name: 'n'.repeat(100), address: 'a'.repeat(240), hours: 'h'.repeat(120) };
  expect(validateDirectory(directory({}, [b])).branches[0]).toMatchObject(b);
});
it('R51-C222-02-UTCID18 rejects branch fields above their limits', () => {
  for (const [field, size] of [['name', 101], ['address', 241], ['hours', 121]]) {
    rejectDirectory(directory({}, [{ ...branch(), [field]: 'a'.repeat(size) }]));
  }
});
it('R51-C222-02-UTCID19 accepts a Google Maps link of 300 characters', () => {
  const prefix = 'https://www.google.com/maps/place/';
  const mapUrl = prefix + 'a'.repeat(300 - prefix.length);
  expect(validateDirectory(directory({}, [{ ...branch(), mapUrl }])).branches[0].mapUrl).toBe(mapUrl);
});
it('R51-C222-02-UTCID20 rejects a map link above 300 characters or outside Maps', () => {
  const prefix = 'https://www.google.com/maps/place/';
  for (const mapUrl of [prefix + 'a'.repeat(301 - prefix.length), 'https://www.google.com/search?q=shop']) {
    rejectDirectory(directory({}, [{ ...branch(), mapUrl }]));
  }
});
it('R51-C222-02-UTCID21 rejects invalid versions before saving', () => {
  for (const expectedVersion of [-1, 1.5, '0']) rejectDirectory({ ...directory(), expectedVersion });
});