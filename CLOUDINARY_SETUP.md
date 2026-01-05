# Cấu hình Cloudinary

## Biến môi trường cần thiết

Thêm các biến môi trường sau vào file `.env`:

```env
CLOUDINARY_CLOUD_NAME=your_cloud_name
CLOUDINARY_API_KEY=your_api_key
CLOUDINARY_API_SECRET=your_api_secret
```

## Cách lấy thông tin Cloudinary

1. Đăng ký tài khoản tại https://cloudinary.com
2. Vào Dashboard
3. Copy các thông tin:
   - Cloud Name
   - API Key
   - API Secret

## Các thay đổi đã thực hiện

1. **File cấu hình Cloudinary**: `src/config/cloudinary.js`
   - Hàm upload file buffer lên Cloudinary
   - Hàm upload file từ đường dẫn local
   - Hàm xóa file từ Cloudinary
   - Hàm xác định resource type (image/video/raw)

2. **Game Controller**: `src/controllers/gameController.js`
   - Chuyển multer từ disk storage sang memory storage
   - Tất cả upload ảnh/video/gif đều lên Cloudinary
   - Ảnh kết quả game (tô màu) lưu lên Cloudinary
   - Puzzle pieces upload lên Cloudinary

3. **PDF Generator**: `src/utils/pdfReportGenerator.js`
   - PDF báo cáo tự động upload lên Cloudinary sau khi tạo
   - Trả về URL Cloudinary thay vì đường dẫn local

4. **Email Service**: `src/services/emailService.js`
   - Hỗ trợ download PDF từ Cloudinary URL để gửi email
   - Tương thích với cả URL Cloudinary và đường dẫn local

5. **Các Controller khác**:
   - `lessonController.js`: Cập nhật để sử dụng Cloudinary URL
   - `classController.js`: Cập nhật để sử dụng Cloudinary URL

## Cấu trúc thư mục trên Cloudinary

- `games/` - Ảnh/video game
- `games/pieces/` - Các mảnh puzzle
- `tomau/ketqua/` - Ảnh kết quả tô màu
- `reports/` - File PDF báo cáo

## Lưu ý

- Tất cả file được upload lên Cloudinary sẽ có URL dạng HTTPS
- File tạm thời được tạo trong quá trình xử lý sẽ tự động xóa sau khi upload
- Hệ thống vẫn tương thích với các URL local cũ (nếu có)

