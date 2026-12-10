const root = '/assets/figma-public/';
const brandRoot = '/assets/services/brand-media/';

const SHARED_STEP_PHOTOS = Object.freeze({
  CHECK_IN: {
    src: brandRoot + 'step-check-in.webp',
    alt: 'Nhân viên PawWorldCare tiếp nhận thú cưng và kiểm tra checklist cùng chủ nuôi',
    position: '50% 30%'
  },
  EXECUTION: {
    src: brandRoot + 'step-execution.webp',
    alt: 'Khu vực chăm sóc sạch sẽ cùng thao tác nhẹ nhàng của nhân viên PawWorldCare',
    position: '50% 45%'
  },
  CHECK_OUT: {
    src: brandRoot + 'step-check-out.webp',
    alt: 'Nhân viên PawWorldCare bàn giao thú cưng và tóm tắt kết quả cho chủ nuôi',
    position: '50% 30%'
  }
});

const GROUP_GALLERY_FALLBACKS = Object.freeze({
  'pet-bathing': [
    { src: brandRoot + 'gallery-grooming-tools.webp', alt: 'Dụng cụ tắm và khăn sạch tại PawWorldCare', position: '50% 50%' },
    { src: brandRoot + 'gallery-spa-result.webp', alt: 'Thú cưng sạch sẽ thư giãn sau buổi spa', position: '50% 40%' }
  ],
  'hair-trimming': [
    { src: brandRoot + 'gallery-grooming-tools.webp', alt: 'Bộ kéo và lược chuyên dụng đã khử khuẩn', position: '50% 50%' },
    { src: brandRoot + 'gallery-spa-result.webp', alt: 'Chó và mèo gọn gàng sau khi tạo kiểu', position: '50% 40%' }
  ],
  'nail-trimming': [
    { src: brandRoot + 'gallery-hygiene-care.webp', alt: 'Kìm cắt móng và dụng cụ chăm sóc an toàn', position: '50% 50%' },
    { src: brandRoot + 'gallery-spa-result.webp', alt: 'Thú cưng thoải mái trên đệm studio', position: '50% 40%' }
  ],
  'ear-eye-cleaning': [
    { src: brandRoot + 'gallery-hygiene-care.webp', alt: 'Bông mềm và dung dịch vệ sinh dịu nhẹ ngoài tai mắt', position: '50% 50%' },
    { src: brandRoot + 'gallery-spa-result.webp', alt: 'Thú cưng thư giãn sau khi vệ sinh tai mắt', position: '50% 40%' }
  ],
  'coat-brushing': [
    { src: brandRoot + 'gallery-grooming-tools.webp', alt: 'Lược chải mượt và khăn chuẩn bị sẵn sàng', position: '50% 50%' },
    { src: brandRoot + 'gallery-spa-result.webp', alt: 'Bộ lông tơi mượt sau khi chải gỡ rối', position: '50% 40%' }
  ],
  'pet-boarding': [
    { src: brandRoot + 'gallery-boarding-suite.webp', alt: 'Phòng lưu trú thoáng sạch và đệm riêng cho bé', position: '50% 50%' },
    { src: brandRoot + 'gallery-home-kit.webp', alt: 'Chuẩn bị bát ăn nước sạch và lịch theo dõi', position: '50% 40%' }
  ],
  'home-care': [
    { src: brandRoot + 'gallery-home-kit.webp', alt: 'Nhân viên PawWorldCare chuẩn bị bữa ăn và nước sạch tại nhà', position: '50% 35%' },
    { src: brandRoot + 'gallery-spa-result.webp', alt: 'Chó và mèo thư giãn trong không gian quen thuộc', position: '50% 40%' }
  ],
  'dog-walking': [
    { src: brandRoot + 'gallery-outdoor-walk.webp', alt: 'Dây dắt an toàn và nước uống khi đi dạo ngoài trời', position: '50% 45%' },
    { src: brandRoot + 'gallery-home-kit.webp', alt: 'Theo dõi checklist chăm sóc sau buổi dạo', position: '50% 35%' }
  ],
  'pet-massage': [
    { src: brandRoot + 'gallery-spa-result.webp', alt: 'Thú cưng thả lỏng và nghỉ ngơi trên đệm êm', position: '50% 40%' },
    { src: brandRoot + 'gallery-grooming-tools.webp', alt: 'Khăn ấm và không gian yên tĩnh tại PawWorldCare', position: '50% 50%' }
  ],
  'pet-transport': [
    { src: brandRoot + 'gallery-transport-carrier.webp', alt: 'Lồng vận chuyển có đệm êm cố định an toàn trên xe', position: '50% 50%' },
    { src: brandRoot + 'gallery-home-kit.webp', alt: 'Checklist bàn giao trước và sau chuyến đi', position: '50% 35%' }
  ],
  'vet-escort': [
    { src: brandRoot + 'gallery-transport-carrier.webp', alt: 'Lồng vận chuyển sạch thoáng chuẩn bị cho lịch hẹn', position: '50% 50%' },
    { src: brandRoot + 'gallery-home-kit.webp', alt: 'Kiểm tra lời dặn và ghi chú bàn giao cho chủ nuôi', position: '50% 35%' }
  ],
  'post-operative-care': [
    { src: brandRoot + 'gallery-home-kit.webp', alt: 'Chuẩn bị nước sạch và theo dõi theo hướng dẫn chăm sóc', position: '50% 35%' },
    { src: brandRoot + 'gallery-hygiene-care.webp', alt: 'Khăn sạch và dụng cụ hỗ trợ vệ sinh nhẹ nhàng', position: '50% 50%' }
  ],
  'basic-health-check': [
    { src: brandRoot + 'gallery-hygiene-care.webp', alt: 'Dụng cụ vệ sinh và hỗ trợ quan sát ngoài da lông', position: '50% 50%' },
    { src: brandRoot + 'gallery-spa-result.webp', alt: 'Thú cưng bình tĩnh trong không gian sáng sạch', position: '50% 40%' }
  ],
  'basic-training': [
    { src: brandRoot + 'gallery-training-rewards.webp', alt: 'Hạt thưởng và dụng cụ tương tác tích cực', position: '50% 50%' },
    { src: brandRoot + 'gallery-outdoor-walk.webp', alt: 'Dây dắt và bài tập đi cạnh chủ', position: '50% 45%' }
  ]
});

function toVisualItem(photo, fallbackAlt = '') {
  if (!photo?.url) return null;
  return {
    src: photo.url,
    alt: photo.alt || fallbackAlt,
    ...(photo.position ? { position: photo.position } : {})
  };
}

// Local illustrations act as fallback; published names, scope, DB photos and prices remain catalog-owned.
export function serviceVisual(service, { allowGeneric = true } = {}) {
  const dbPhotos = service?.details?.photos;
  if (Array.isArray(dbPhotos) && dbPhotos.length > 0) {
    const heroPhoto = dbPhotos.find((item) => item.role === 'HERO') ?? dbPhotos[0];
    const visual = toVisualItem(heroPhoto, service.name);
    if (visual) return visual;
  }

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

export function serviceGallery(service, { allowGeneric = true } = {}) {
  const dbPhotos = Array.isArray(service?.details?.photos) ? service.details.photos : [];
  const dbHero = toVisualItem(dbPhotos.find((item) => item.role === 'HERO') ?? dbPhotos[0], service?.name);
  const hero = dbHero ?? serviceVisual(service, { allowGeneric });

  const dbGallery = dbPhotos
    .filter((item) => item.role === 'GALLERY')
    .map((item) => toVisualItem(item, service?.name))
    .filter(Boolean);

  const extraGallery = dbGallery.length
    ? dbGallery
    : hero
      ? (GROUP_GALLERY_FALLBACKS[service?.code] ?? [])
      : [];

  const gallery = hero ? [hero, ...extraGallery] : extraGallery;
  const findStep = (role, fallback) =>
    toVisualItem(dbPhotos.find((item) => item.role === role), fallback.alt) ?? fallback;

  return {
    hero,
    gallery,
    stepPhotos: {
      CHECK_IN: findStep('STEP_CHECK_IN', SHARED_STEP_PHOTOS.CHECK_IN),
      EXECUTION: findStep('STEP_EXECUTION', SHARED_STEP_PHOTOS.EXECUTION),
      CHECK_OUT: findStep('STEP_CHECK_OUT', SHARED_STEP_PHOTOS.CHECK_OUT)
    }
  };
}
