/**
 * Utility functions để xử lý URL ảnh/video/gif
 * Hỗ trợ cả Cloudinary URL và local path (tương thích ngược)
 */

/**
 * Normalize URL - chuyển đổi local path thành URL đầy đủ hoặc giữ nguyên nếu đã là URL
 * @param {string} urlOrPath - URL Cloudinary hoặc đường dẫn local
 * @param {string} baseUrl - Base URL của server (optional, mặc định là '/uploads')
 * @returns {string|null} - URL đầy đủ hoặc null nếu input rỗng
 */
const normalizeUrl = (urlOrPath, baseUrl = '/uploads') => {
	if (!urlOrPath) return null;
	
	// Nếu đã là URL đầy đủ (Cloudinary hoặc HTTP/HTTPS), trả về trực tiếp
	if (typeof urlOrPath === 'string' && (urlOrPath.startsWith('http://') || urlOrPath.startsWith('https://'))) {
		return urlOrPath;
	}
	
	// Nếu là đường dẫn local, chuyển thành URL
	if (typeof urlOrPath === 'string') {
		// Loại bỏ backslash và normalize path
		let normalizedPath = urlOrPath.replace(/\\/g, '/');
		
		// Nếu đã bắt đầu bằng /uploads, đây là file local cũ
		// File này có thể không tồn tại nữa vì đã migrate lên Cloudinary
		if (normalizedPath.startsWith('/uploads/')) {
			// Log warning
			console.warn(`⚠️  Request to local file: ${normalizedPath} - File may not exist (migrated to Cloudinary)`);
			// Trả về null để frontend biết file không tồn tại và hiển thị placeholder
			return null;
		}
		
		// Nếu bắt đầu bằng /games/ (path cũ không có /uploads)
		// Đây là file local cũ đã migrate lên Cloudinary
		if (normalizedPath.startsWith('/games/')) {
			console.warn(`⚠️  Request to local file: ${normalizedPath} - File may not exist (migrated to Cloudinary)`);
			// Trả về null vì file không tồn tại
			return null;
		}
		
		// Nếu bắt đầu bằng uploads/, thêm dấu /
		if (normalizedPath.startsWith('uploads/')) {
			return '/' + normalizedPath;
		}
		
		// Nếu bắt đầu bằng games/ (không có dấu / đầu)
		if (normalizedPath.startsWith('games/')) {
			console.warn(`⚠️  Request to local file: ${normalizedPath} - File may not exist (migrated to Cloudinary)`);
			return baseUrl + '/' + normalizedPath;
		}
		
		// Nếu bắt đầu bằng /, nhưng không phải /uploads hoặc /games
		// Có thể là path khác, giữ nguyên
		if (normalizedPath.startsWith('/')) {
			// Kiểm tra xem có phải là path local không (không phải URL)
			if (!normalizedPath.match(/^\/[a-zA-Z0-9_\-\.\/]+$/)) {
				// Có thể là path hợp lệ, giữ nguyên
				return normalizedPath;
			}
			// Nếu là path đơn giản, có thể là local path cũ
			console.warn(`⚠️  Request to local file: ${normalizedPath} - File may not exist (migrated to Cloudinary)`);
			return normalizedPath;
		}
		
		// Nếu chỉ là filename (không có path và không có dấu /)
		if (!normalizedPath.includes('/')) {
			// Có thể là filename đơn giản (có thể có hoặc không có extension)
			// Kiểm tra xem có phải là filename của game không
			if (normalizedPath.match(/^(file_|image_|video_|media_|game_)/)) {
				console.warn(`⚠️  Request to local file: ${normalizedPath} - File may not exist (migrated to Cloudinary)`);
			}
			// Thêm vào /uploads/games/ (giả định là game file)
			return baseUrl + '/games/' + normalizedPath;
		}
		
		// Các trường hợp khác, thêm baseUrl
		return baseUrl + '/' + normalizedPath;
	}
	
	return null;
};

/**
 * Normalize nhiều URL trong một object
 * @param {Object} data - Object chứa các field có thể là URL
 * @param {Array<string>} urlFields - Danh sách tên các field cần normalize
 * @param {string} baseUrl - Base URL của server
 * @returns {Object} - Object đã được normalize
 */
const normalizeUrlsInObject = (data, urlFields = ['imageUrl', 'anhDaiDien', 'mediaUrl', 'tepKetQua', 'resultImage', 'originalImage', 'outlineImage', 'phuongTien', 'anhGoc'], baseUrl = '/uploads') => {
	if (!data || typeof data !== 'object') return data;
	
	if (Array.isArray(data)) {
		return data.map(item => normalizeUrlsInObject(item, urlFields, baseUrl));
	}
	
	const normalized = { ...data };
	
	const urlFieldPattern = /(url|image|anh|phuongTien|media|tepKetQua|resultImage|originalImage|outlineImage|duongDan|anhVien|amThanh|path|file)/i;
	
	urlFields.forEach(field => {
		if (normalized[field] !== undefined && normalized[field] !== null) {
			if (typeof normalized[field] === 'string') {
				normalized[field] = normalizeUrl(normalized[field], baseUrl);
			}
		}
	});
	
	// Normalize tất cả các field có thể chứa URL/image
	Object.keys(normalized).forEach(key => {
		const value = normalized[key];
		
		// Bỏ qua các field đã được normalize ở trên
		if (urlFields.includes(key)) {
			return;
		}
		
		// Bỏ qua các field không cần normalize
		if (['_id', '__v', 'createdAt', 'updatedAt', 'id', 'key', 'type', 'title', 'tieuDe', 'description', 'moTa', 'category', 'danhMuc', 'level', 'capDo'].includes(key)) {
			return;
		}
		
		// Nếu field name gợi ý đây là URL/image field và value là string
		if (urlFieldPattern.test(key) && typeof value === 'string' && value.length > 0) {
			// Chỉ normalize nếu chưa phải là HTTP/HTTPS URL
			if (!value.startsWith('http://') && !value.startsWith('https://')) {
				const oldValue = normalized[key];
				normalized[key] = normalizeUrl(value, baseUrl);
				// Log để debug (chỉ trong development)
				if (process.env.NODE_ENV === 'development' && oldValue !== normalized[key]) {
					console.log(`[URL Normalize] ${key}: "${oldValue}" -> "${normalized[key]}"`);
				}
			}
		}
		// Nếu là string và có thể là filename/path (không phải URL, không phải text thông thường)
		else if (typeof value === 'string' && value.length > 0 && value.length < 200) {
			// Kiểm tra nếu có vẻ là filename hoặc path
			// Pattern: bắt đầu bằng "file_", "image_", "video_", "media_" hoặc chứa dấu gạch dưới, không có khoảng trắng
			const looksLikeFilename = /^(file_|image_|video_|media_)[a-zA-Z0-9_\-\.]+$/.test(value) || 
			                          (/^[a-zA-Z0-9_\-\.]+$/.test(value) && value.includes('_') && !value.includes(' '));
			// Hoặc có vẻ là path (có chứa dấu gạch chéo hoặc backslash)
			const looksLikePath = value.includes('/') || value.includes('\\');
			
			if ((looksLikeFilename || looksLikePath) && !value.startsWith('http://') && !value.startsWith('https://')) {
				const oldValue = normalized[key];
				normalized[key] = normalizeUrl(value, baseUrl);
				// Log để debug (chỉ trong development)
				if (process.env.NODE_ENV === 'development' && oldValue !== normalized[key]) {
					console.log(`[URL Normalize] ${key}: "${oldValue}" -> "${normalized[key]}"`);
				}
			}
		}
		// Nếu là array, normalize từng phần tử
		else if (Array.isArray(value)) {
			normalized[key] = value.map(item => {
				if (typeof item === 'object' && item !== null && !(item instanceof Date)) {
					return normalizeUrlsInObject(item, urlFields, baseUrl);
				}
				return item;
			});
		}
		// Nếu là object (không phải Date, không phải Mongoose document), normalize recursively
		else if (typeof value === 'object' && value !== null && !(value instanceof Date) && !value._id && !value.toString) {
			normalized[key] = normalizeUrlsInObject(value, urlFields, baseUrl);
		}
	});
	
	return normalized;
};

/**
 * Normalize URL trong array của objects
 * @param {Array} array - Array các objects
 * @param {Array<string>} urlFields - Danh sách tên các field cần normalize
 * @param {string} baseUrl - Base URL của server
 * @returns {Array} - Array đã được normalize
 */
const normalizeUrlsInArray = (array, urlFields = ['imageUrl', 'anhDaiDien', 'mediaUrl', 'tepKetQua', 'resultImage'], baseUrl = '/uploads') => {
	if (!Array.isArray(array)) return array;
	return array.map(item => normalizeUrlsInObject(item, urlFields, baseUrl));
};

module.exports = {
	normalizeUrl,
	normalizeUrlsInObject,
	normalizeUrlsInArray
};

