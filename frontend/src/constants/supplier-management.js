// Supplier Management (Admin). The limits mirror backend/src/constants/supplier-fields.js; the backend enforces them.
export const SUPPLIER_FORM_LIMITS = Object.freeze({ nameMax: 200, contactNameMax: 100, emailMax: 254, productsMax: 200 });
// "+84 (28) 3812 3456" is 18 characters; leave a little room for separators.
export const SUPPLIER_PHONE_INPUT_MAX_LENGTH = 20;
export const SUPPLIER_STATUS_LABELS = Object.freeze({ ACTIVE: 'Đang hợp tác', STOPPED: 'Ngừng hợp tác' });
export const SUPPLIER_TABS = Object.freeze([['ACTIVE', 'Đang hợp tác'], ['STOPPED', 'Ngừng hợp tác'], ['ALL', 'Tất cả']]);

// Texts R3 has no message for. They are chosen by the developer and listed in the code status for review (D-244).
export const SUPPLIER_MANAGEMENT_TEXT = Object.freeze({
  empty: 'Chưa có nhà cung cấp nào trong mục này.',
  loadFailed: 'Chưa tải được danh sách nhà cung cấp',
  noPermission: 'Bạn không có quyền quản lý nhà cung cấp.',
  versionConflict: 'Nhà cung cấp vừa được người khác sửa. Vui lòng tải lại.',
  stateConflict: 'Trạng thái hợp tác vừa được thay đổi. Vui lòng tải lại.',
  productNotFound: 'Có sản phẩm không còn trong danh mục. Vui lòng chọn lại.',
  notFound: 'Không tìm thấy nhà cung cấp này.',
  tooManyProducts: 'Tối đa 200 sản phẩm.',
  saveFirst: 'Lưu hoặc bỏ thay đổi trước khi đổi trạng thái hợp tác.',
  noProducts: 'Chưa chọn sản phẩm nào.',
  hiddenProduct: 'đang ẩn',
  searchProducts: 'Tìm sản phẩm theo tên hoặc mã',
  noProductFound: 'Không tìm thấy sản phẩm nào.',
  discardTitle: 'Bỏ thay đổi chưa lưu?',
  discardDescription: 'Các thay đổi bạn vừa nhập chưa được lưu và sẽ bị mất nếu tiếp tục.',
  keepEditing: 'Tiếp tục sửa',
  discardChanges: 'Bỏ thay đổi',
  refreshing: 'Đang cập nhật danh sách…',
  invalidControlChars: 'Không được chứa ký tự điều khiển như tab.',
  invalidPhone: 'Vui lòng nhập số điện thoại hợp lệ: di động 10 số, máy bàn 11 số bắt đầu bằng 02, hoặc dạng +84.',
  stopped: 'Đã ngừng hợp tác với nhà cung cấp {name}.',
  resumed: 'Đã hợp tác lại với nhà cung cấp {name}.'
});
