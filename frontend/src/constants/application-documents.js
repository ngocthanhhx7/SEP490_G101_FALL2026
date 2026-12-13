export const APPLICATION_DOCUMENT_LABELS = Object.freeze({
  IDENTITY: 'Giấy tờ định danh (hồ sơ cũ)', IDENTITY_FRONT: 'Mặt trước CCCD',
  PASSPORT: 'Trang thông tin hộ chiếu', IDENTITY_BACK: 'Mặt sau CCCD', PORTRAIT: 'Ảnh chân dung', CERTIFICATE: 'Chứng chỉ', OTHER: 'Tài liệu bổ sung'
});
export const REQUIRED_APPLICATION_IMAGES = {
  CCCD: ['IDENTITY_FRONT', 'IDENTITY_BACK', 'PORTRAIT'],
  PASSPORT: ['PASSPORT', 'PORTRAIT']
};
