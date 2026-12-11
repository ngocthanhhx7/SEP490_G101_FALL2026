export const MAX_BRANCHES = 12;
export const MAX_CHAT_MESSAGE = 500;
export const CONTACT_FIELDS = Object.freeze({
  phone: { label: 'Điện thoại hỗ trợ', max: 18 },
  email: { label: 'Email công khai', max: 120 },
  zalo: { label: 'Zalo', max: 300, hosts: ['zalo.me'] },
  facebook: { label: 'Facebook', max: 300, hosts: ['facebook.com', 'www.facebook.com', 'fb.com'] },
  tiktok: { label: 'TikTok', max: 300, hosts: ['tiktok.com', 'www.tiktok.com'] },
  instagram: { label: 'Instagram', max: 300, hosts: ['instagram.com', 'www.instagram.com'] }
});
export const MAP_HOSTS = Object.freeze(['maps.app.goo.gl', 'maps.google.com', 'www.google.com', 'google.com']);
export const BRANCH_FIELDS = Object.freeze({ name: 100, address: 240, hours: 120, mapUrl: 300 });
