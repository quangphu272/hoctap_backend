const cloudinary = require('cloudinary').v2;
const { Readable } = require('stream');

// Hàm kiểm tra và cấu hình Cloudinary
const configureCloudinary = () => {
	const cloudName = process.env.CLOUDINARY_CLOUD_NAME;
	const apiKey = process.env.CLOUDINARY_API_KEY;
	const apiSecret = process.env.CLOUDINARY_API_SECRET;

	if (!cloudName || !apiKey || !apiSecret) {
		console.error('❌ Cloudinary configuration missing!');
		console.error('Required environment variables:');
		console.error('  - CLOUDINARY_CLOUD_NAME:', cloudName ? '✓' : '✗');
		console.error('  - CLOUDINARY_API_KEY:', apiKey ? '✓' : '✗');
		console.error('  - CLOUDINARY_API_SECRET:', apiSecret ? '✓' : '✗');
		throw new Error('Cloudinary configuration is incomplete. Please check your .env file.');
	}

	cloudinary.config({
		cloud_name: cloudName,
		api_key: apiKey,
		api_secret: apiSecret
	});

	console.log('✓ Cloudinary configured successfully');
	return true;
};

// Cấu hình Cloudinary khi module được load
let isConfigured = false;
try {
	isConfigured = configureCloudinary();
} catch (error) {
	console.error('Failed to configure Cloudinary:', error.message);
	// Không throw error ở đây để app vẫn có thể khởi động, nhưng sẽ báo lỗi khi upload
}

/**
 * Upload file buffer lên Cloudinary
 * @param {Buffer} buffer - File buffer
 * @param {string} folder - Thư mục trên Cloudinary (ví dụ: 'games', 'reports', 'tomau/ketqua')
 * @param {string} resourceType - Loại resource: 'image', 'video', 'raw' (cho PDF)
 * @param {string} publicId - Public ID cho file (optional)
 * @returns {Promise<{url: string, secure_url: string, public_id: string}>}
 */
const uploadToCloudinary = (buffer, folder, resourceType = 'image', publicId = null) => {
	return new Promise((resolve, reject) => {
		// Kiểm tra lại cấu hình trước khi upload
		if (!isConfigured) {
			try {
				configureCloudinary();
				isConfigured = true;
			} catch (error) {
				return reject(new Error('Cloudinary chưa được cấu hình. Vui lòng kiểm tra file .env với các biến: CLOUDINARY_CLOUD_NAME, CLOUDINARY_API_KEY, CLOUDINARY_API_SECRET'));
			}
		}

		// Validate buffer
		if (!buffer || !Buffer.isBuffer(buffer)) {
			return reject(new Error('Invalid buffer provided for upload'));
		}

		const uploadOptions = {
			folder: folder,
			resource_type: resourceType,
			use_filename: true,
			unique_filename: true,
			overwrite: false
		};

		if (publicId) {
			uploadOptions.public_id = publicId;
		}

		const uploadStream = cloudinary.uploader.upload_stream(
			uploadOptions,
			(error, result) => {
				if (error) {
					console.error('Cloudinary upload error:', error);
					reject(error);
				} else {
					resolve({
						url: result.url,
						secure_url: result.secure_url,
						public_id: result.public_id,
						format: result.format,
						width: result.width,
						height: result.height,
						bytes: result.bytes
					});
				}
			}
		);

		// Tạo stream từ buffer
		const readableStream = new Readable();
		readableStream.push(buffer);
		readableStream.push(null);
		readableStream.pipe(uploadStream);
	});
};

/**
 * Upload file từ đường dẫn local lên Cloudinary
 * @param {string} filePath - Đường dẫn file local
 * @param {string} folder - Thư mục trên Cloudinary
 * @param {string} resourceType - Loại resource
 * @param {string} publicId - Public ID cho file (optional)
 * @returns {Promise<{url: string, secure_url: string, public_id: string}>}
 */
const uploadFileToCloudinary = (filePath, folder, resourceType = 'image', publicId = null) => {
	return new Promise((resolve, reject) => {
		// Kiểm tra lại cấu hình trước khi upload
		if (!isConfigured) {
			try {
				configureCloudinary();
				isConfigured = true;
			} catch (error) {
				return reject(new Error('Cloudinary chưa được cấu hình. Vui lòng kiểm tra file .env với các biến: CLOUDINARY_CLOUD_NAME, CLOUDINARY_API_KEY, CLOUDINARY_API_SECRET'));
			}
		}

		const uploadOptions = {
			folder: folder,
			resource_type: resourceType,
			use_filename: true,
			unique_filename: true,
			overwrite: false
		};

		if (publicId) {
			uploadOptions.public_id = publicId;
		}

		cloudinary.uploader.upload(
			filePath,
			uploadOptions,
			(error, result) => {
				if (error) {
					console.error('Cloudinary upload error:', error);
					reject(error);
				} else {
					resolve({
						url: result.url,
						secure_url: result.secure_url,
						public_id: result.public_id,
						format: result.format,
						width: result.width,
						height: result.height,
						bytes: result.bytes
					});
				}
			}
		);
	});
};

/**
 * Xóa file từ Cloudinary
 * @param {string} publicId - Public ID của file cần xóa
 * @param {string} resourceType - Loại resource: 'image', 'video', 'raw'
 * @returns {Promise}
 */
const deleteFromCloudinary = (publicId, resourceType = 'image') => {
	return cloudinary.uploader.destroy(publicId, {
		resource_type: resourceType
	});
};

/**
 * Xác định resource type từ mimetype
 * @param {string} mimetype - MIME type của file
 * @returns {string} - 'image', 'video', hoặc 'raw'
 */
const getResourceType = (mimetype) => {
	if (mimetype.startsWith('image/')) {
		return 'image';
	} else if (mimetype.startsWith('video/')) {
		return 'video';
	} else if (mimetype === 'application/pdf' || mimetype === 'application/octet-stream') {
		return 'raw';
	}
	return 'raw'; // Mặc định cho các file khác (PDF, etc.)
};

// Hàm kiểm tra cấu hình (dùng để debug)
const checkConfiguration = () => {
	const cloudName = process.env.CLOUDINARY_CLOUD_NAME;
	const apiKey = process.env.CLOUDINARY_API_KEY;
	const apiSecret = process.env.CLOUDINARY_API_SECRET;

	return {
		cloudName: cloudName ? `${cloudName.substring(0, 4)}...` : 'MISSING',
		apiKey: apiKey ? `${apiKey.substring(0, 4)}...` : 'MISSING',
		apiSecret: apiSecret ? '***' : 'MISSING',
		isConfigured: !!(cloudName && apiKey && apiSecret)
	};
};

module.exports = {
	cloudinary,
	uploadToCloudinary,
	uploadFileToCloudinary,
	deleteFromCloudinary,
	getResourceType,
	checkConfiguration,
	configureCloudinary
};

