# Hướng dẫn Debug Cloudinary

## Kiểm tra cấu hình

### 1. Kiểm tra file .env

Đảm bảo file `.env` nằm ở thư mục gốc của project (cùng cấp với `package.json`) và có đầy đủ các biến sau:

```env
CLOUDINARY_CLOUD_NAME=your_cloud_name
CLOUDINARY_API_KEY=your_api_key
CLOUDINARY_API_SECRET=your_api_secret
```

**Lưu ý quan trọng:**
- Không có khoảng trắng trước/sau dấu `=`
- Không có dấu ngoặc kép `"` hoặc `'` bao quanh giá trị
- Không có comment `#` trên cùng dòng với biến

**Ví dụ ĐÚNG:**
```env
CLOUDINARY_CLOUD_NAME=dxample123
CLOUDINARY_API_KEY=123456789012345
CLOUDINARY_API_SECRET=abcdefghijklmnopqrstuvwxyz123456
```

**Ví dụ SAI:**
```env
CLOUDINARY_CLOUD_NAME = dxample123  # ❌ Có khoảng trắng
CLOUDINARY_API_KEY="123456789012345"  # ❌ Có dấu ngoặc kép
CLOUDINARY_API_SECRET=abc # comment  # ❌ Có comment trên cùng dòng
```

### 2. Kiểm tra server đã load .env chưa

Thêm vào đầu file `src/server.js` để debug:

```javascript
console.log('Environment variables check:');
console.log('CLOUDINARY_CLOUD_NAME:', process.env.CLOUDINARY_CLOUD_NAME ? '✓ Set' : '✗ Missing');
console.log('CLOUDINARY_API_KEY:', process.env.CLOUDINARY_API_KEY ? '✓ Set' : '✗ Missing');
console.log('CLOUDINARY_API_SECRET:', process.env.CLOUDINARY_API_SECRET ? '✓ Set' : '✗ Missing');
```

### 3. Kiểm tra trong code

Thêm endpoint debug tạm thời vào `src/routes/modules/games.js`:

```javascript
const { checkConfiguration } = require('../../config/cloudinary');

router.get('/debug/cloudinary-config', (req, res) => {
	const config = checkConfiguration();
	res.json({
		success: true,
		config: config,
		message: config.isConfigured 
			? 'Cloudinary đã được cấu hình đúng' 
			: 'Cloudinary chưa được cấu hình. Kiểm tra file .env'
	});
});
```

Sau đó truy cập: `http://localhost:5000/api/games/debug/cloudinary-config`

### 4. Các lỗi thường gặp

#### Lỗi: "Must supply api_key"
- **Nguyên nhân:** Biến `CLOUDINARY_API_KEY` không được load từ .env
- **Giải pháp:**
  1. Kiểm tra file .env có đúng tên biến không
  2. Kiểm tra file .env có ở thư mục gốc không
  3. Restart server sau khi sửa .env
  4. Kiểm tra không có khoảng trắng thừa

#### Lỗi: "Invalid API Key"
- **Nguyên nhân:** API Key không đúng hoặc không hợp lệ
- **Giải pháp:** Lấy lại API Key từ Cloudinary Dashboard

#### Lỗi: "Cloud name is invalid"
- **Nguyên nhân:** Cloud name không đúng
- **Giải pháp:** Kiểm tra Cloud name trong Cloudinary Dashboard

### 5. Test upload thủ công

Tạo file test `test-cloudinary.js`:

```javascript
require('dotenv').config();
const { uploadToCloudinary, checkConfiguration } = require('./src/config/cloudinary');
const fs = require('fs');

async function test() {
	console.log('Checking configuration...');
	const config = checkConfiguration();
	console.log(config);
	
	if (!config.isConfigured) {
		console.error('❌ Configuration incomplete!');
		return;
	}
	
	console.log('✓ Configuration OK');
	console.log('Testing upload...');
	
	// Tạo một buffer test (1x1 pixel PNG)
	const testBuffer = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
	
	try {
		const result = await uploadToCloudinary(testBuffer, 'test', 'image');
		console.log('✓ Upload successful!');
		console.log('URL:', result.secure_url);
	} catch (error) {
		console.error('❌ Upload failed:', error.message);
	}
}

test();
```

Chạy: `node test-cloudinary.js`

### 6. Với Vercel

Nếu deploy lên Vercel, cần thêm biến môi trường trong Vercel Dashboard:
1. Vào Project Settings
2. Vào Environment Variables
3. Thêm 3 biến: `CLOUDINARY_CLOUD_NAME`, `CLOUDINARY_API_KEY`, `CLOUDINARY_API_SECRET`
4. Redeploy

