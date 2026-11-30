const root = '/assets/figma-public/';
// Local illustrations only; published names, scope and prices remain catalog-owned.
export function serviceVisual(service, { allowGeneric = true } = {}) {
  const photos = {
    'pet-bathing': ['bathing', 'Tắm và làm sạch lông cho chó', '45% 35%'],
    'hair-trimming': ['grooming', 'Cắt tỉa lông cho chó Poodle', '50% 35%'],
    'nail-trimming': ['nail-care', 'Người chăm sóc cắt móng cho chó bằng kìm chuyên dụng', '50% 45%'],
    'ear-eye-cleaning': ['ear-care', 'Nhân viên kiểm tra và chăm sóc tai cho chó', '50% 30%'],
    'coat-brushing': ['coat-care', 'Người chăm sóc chải lông cho chó', '45% 25%'],
    'pet-boarding': ['boarding', 'Mèo nghỉ ngơi trên giường riêng', '50% 15%'],
    'pet-transport': ['transport', 'Lồng vận chuyển thú cưng', '50% 50%'],
    'post-operative-care': ['recovery-care', 'Chó đeo vòng bảo vệ và nghỉ ngơi trên đệm trong thời gian hồi phục', '50% 45%'],
    'basic-health-check': ['health', 'Kiểm tra thú cưng bằng ống nghe', '50% 40%'],
    'basic-training': ['training', 'Huấn luyện chó ngoài trời', '50% 55%'],
    'pet-massage': ['pet-massage', 'Người chăm sóc massage thư giãn vùng cổ và vai cho chó', '28% 72%']
  };
  if (Object.hasOwn(photos, service.code)) {
    const [file, alt, position] = photos[service.code];
    return { src: '/assets/services/' + file + '.webp', alt, ...(position ? { position } : {}) };
  }
  if (service.code === 'home-care') return { src: root + 'home-Image659.webp', alt: 'Chăm sóc và chơi cùng chó, mèo tại nhà', position: '50% 35%' };
  if (service.code === 'dog-walking') return { src: root + 'home-Image658.webp', alt: 'Người chăm sóc dắt chó đi dạo', position: '50% 45%' };
  if (service.code === 'vet-escort') return { src: root + 'home-Image660.webp', alt: 'Thú cưng tại phòng khám thú y', position: '50% 25%' };
  if (!allowGeneric) return null;
  const name = service.name.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/g, 'd').toLowerCase();
  if (/di dao|walk/.test(name)) return { src: root + 'home-Image658.webp', alt: 'Người chăm sóc dắt chó đi dạo', position: '50% 45%' };
  if (/thu y|vet/.test(name)) return { src: root + 'home-Image660.webp', alt: 'Thú cưng tại phòng khám thú y', position: '50% 25%' };
  if (service.species.length === 1 && service.species[0] === 'CAT') return { src: root + 'home-Image650.webp', alt: 'Những chú mèo trong không gian quen thuộc' };
  return { src: root + 'home-Image659.webp', alt: 'Chăm sóc và chơi cùng chó, mèo tại nhà', position: '50% 35%' };
}
