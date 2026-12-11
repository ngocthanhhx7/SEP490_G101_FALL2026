// Public help copy. Keep paths aligned with the route manifest and review changes with the help pages.
export const topics = Object.freeze({
  services: { label: 'Danh mục dịch vụ, có dịch vụ gì', phrases: [] },
  booking: {
    label: 'Đặt dịch vụ',
    phrases: ['dat dich vu', 'dat lich', 'cham soc tai nha', 'dat hen', 'dat grooming', 'tam tia', 'dich vu cham soc', 'dat nguoi cham', 'gui cho', 'cho di dao', 'cat mong', 'tam cho', 'tam meo', 'dua be den lich hen thu y', 'dua thu cung den lich hen thu y'],
    title: 'Đặt lịch chăm sóc',
    text: 'Chọn dịch vụ, xem hình thức phục vụ và yêu cầu chuẩn bị. Đăng nhập để chọn thú cưng và khung giờ, rồi kiểm tra thông tin trước khi xác nhận.',
    note: 'Giá và khung giờ thực tế hiển thị trong quy trình đặt lịch.',
    link: ['/services', 'Xem dịch vụ']
  },
  appointments: {
    label: 'Xem lịch hẹn',
    phrases: ['lich hen cua toi', 'xem lich hen', 'doi lich', 'huy lich', 'don cham soc', 'lich da dat', 'lich su dat', 'lich hen o dau', 'dieu chinh lich'],
    title: 'Quản lý lịch đã đặt',
    text: 'Đăng nhập và mở Lịch hẹn để xem trạng thái, chi tiết và các thao tác đang khả dụng cho lịch của bạn.',
    link: ['/account/bookings', 'Mở lịch hẹn']
  },
  products: {
    label: 'Mua sản phẩm',
    phrases: ['san pham', 'mua hang', 'do cho thu cung', 'gio hang', 'con hang', 'thuc an', 'mua do', 'mua hat', 'do choi cho', 'do choi meo', 'day dat', 'vong co'],
    title: 'Tìm sản phẩm cho bé',
    text: 'Mở danh mục để tìm theo tên hoặc nhóm sản phẩm. Trang chi tiết hiển thị giá và tình trạng hiện tại. Bạn có thể thêm sản phẩm khả dụng vào giỏ rồi kiểm tra trước khi đặt.',
    link: ['/products', 'Xem sản phẩm']
  },
  orders: {
    label: 'Xem đơn mua hàng',
    phrases: ['don mua hang', 'don hang', 'theo doi don', 'giao toi dau', 'lich su mua', 'kiem tra don', 'bao gio giao', 'tinh trang don'],
    title: 'Theo dõi đơn mua hàng',
    text: 'Đăng nhập và mở Đơn mua hàng để xem trạng thái và phương thức nhận hàng đã chọn.',
    link: ['/customer/product-orders', 'Mở đơn mua hàng']
  },
  policy: {
    label: 'Đổi trả hoặc báo lỗi sản phẩm',
    phrases: ['doi tra', 'hoan tien', 'san pham loi', 'bao loi', 'chinh sach mua', 'giao sai', 'bao hanh'],
    title: 'Chính sách mua hàng',
    text: 'Xem chính sách hiện hành và vào chi tiết đơn mua hàng để kiểm tra thao tác được hỗ trợ. Nếu cần nhân viên kiểm tra, dùng form liên hệ.',
    link: ['/policies/purchase', 'Xem chính sách mua hàng']
  },
  location: {
    label: 'Địa chỉ cửa hàng',
    phrases: ['dia chi', 'cua hang', 'chi nhanh', 'chi duong', 'bang do', 'ban do', 'gio mo cua', 'o dau', 'den tan noi', 'dia chi o dau', 'mua hang tai cua hang'],
    title: 'Cửa hàng và chi nhánh',
    text: 'Mở trang Liên hệ để xem địa chỉ, giờ hoạt động và chỉ đường tới các điểm đã công bố. Bạn có thể hỏi cửa hàng về việc mua sản phẩm hoặc đăng ký dịch vụ trực tiếp.',
    link: ['/contact#storefront-directory', 'Xem địa chỉ cửa hàng']
  },
  contact: {
    label: 'Liên hệ hỗ trợ',
    phrases: ['lien he', 'hotline', 'so dien thoai', 'nhan vien ho tro', 'zalo', 'facebook', 'email', 'tu van'],
    title: 'Liên hệ Paw World Care',
    text: 'Mở trang Liên hệ để xem các kênh đang công bố hoặc gửi lời nhắn qua biểu mẫu hỗ trợ.',
    link: ['/contact', 'Mở trang liên hệ']
  },
  pets: {
    label: 'Thêm hồ sơ thú cưng',
    phrases: ['ho so thu cung', 'them thu cung', 'them be', 'sua ho so cua be', 'tao ho so', 'them cho', 'them meo'],
    title: 'Hồ sơ thú cưng',
    text: 'Đăng nhập, mở hồ sơ thú cưng và thêm thông tin của bé. Kiểm tra thông tin chăm sóc trước khi lưu và chọn đúng bé khi đặt lịch.',
    link: ['/account/pets', 'Mở hồ sơ thú cưng']
  },
  health: {
    label: 'Thú cưng không khỏe',
    phrases: ['khong khoe', 'kho tho', 'co giat', 'bi benh', 'dinh duong', 'lieu thuoc', 'ngo doc', 'bi non', 'non mua', 'bo an', 'khong an', 'chay mau'],
    title: '🐾 Hỏi bác sĩ thú y',
    text: 'Nếu bé có triệu chứng hoặc bạn cần tư vấn dinh dưỡng riêng, hãy liên hệ bác sĩ thú y để được hướng dẫn theo tình trạng của bé.',
    note: 'Nếu bé đang trong tình trạng khẩn cấp, hãy gọi cơ sở thú y ngay.'
  }
});

export const fallback = {
  title: 'Pô chưa rõ ý bạn',
  text: 'Bạn có thể chọn một gợi ý bên dưới hoặc cho Pô biết bạn đang cần làm gì trên PawWorld nhé.',
  link: ['/contact', 'Xem các cách liên hệ']
};
