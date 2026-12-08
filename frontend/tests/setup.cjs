const { TextEncoder, TextDecoder } = require('node:util');
global.TextEncoder = TextEncoder;
global.TextDecoder = TextDecoder;
require('@testing-library/jest-dom');
// CI chạy chậm hơn máy cá nhân; chờ tối đa 3 giây thay vì 1 giây mặc định.
require('@testing-library/react').configure({ asyncUtilTimeout: 3000 });
