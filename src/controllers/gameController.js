const Joi = require('joi');
const Game = require('../models/TroChoi');
const Child = require('../models/TreEm');
const User = require('../models/NguoiDung');
const multer = require('multer');
const path = require('path');
const fs = require('fs');
const { generateItemResultReportPdf } = require('../utils/pdfReportGenerator');
const { sendReportEmail } = require('../services/emailService');
const { uploadToCloudinary, getResourceType, checkConfiguration } = require('../config/cloudinary');
const { normalizeUrlsInObject, normalizeUrlsInArray, normalizeUrl } = require('../utils/urlHelper');

// Sử dụng memory storage để upload lên Cloudinary
const storage = multer.memoryStorage();

const upload = multer({ 
	storage: storage,
	limits: { fileSize: 50 * 1024 * 1024 },
	fileFilter: (req, file, cb) => {
		if (file.mimetype.startsWith('image/') || 
		    file.mimetype.startsWith('video/') ||
		    file.mimetype === 'image/gif' ||
		    file.mimetype === 'application/pdf') {
			cb(null, true);
		} else {
			cb(new Error('Only image, video, gif, and PDF files are allowed'), false);
		}
	}
});

const listGames = async (req, res, next) => {
	try {
		const { page = 1, limit = 20, type: loai, category: danhMuc, level: capDo, lop, search } = req.query;
		const filter = { trangThai: true };
		if (loai) {
			if (loai === 'guess_action') {
				filter.loai = { $in: ['guess_action', 'guessing'] };
			} else {
				filter.loai = loai;
			}
		}
		if (danhMuc) filter.danhMuc = danhMuc;
		if (capDo) filter.capDo = capDo;
		
		// Admin xem tất cả, giáo viên xem theo lớp
		let teacherClassIds = null;
		if (req.user && req.user.vaiTro === 'giaoVien' && !lop) {
			// Giáo viên chỉ xem game của lớp mình
			const Class = require('../models/Lop');
			const classes = await Class.find({ giaoVien: req.user.id || req.user._id }).select('_id');
			teacherClassIds = classes.map(c => c._id);
			filter.lop = { $in: teacherClassIds };
		} else if (lop) {
			filter.lop = lop;
		}
		
		if (search) {
			const Class = require('../models/Lop');
			const searchRegex = new RegExp(search, 'i');
			const matchingClasses = await Class.find({
				tenLop: searchRegex,
				...(teacherClassIds ? { _id: { $in: teacherClassIds } } : {})
			}).select('_id');
			const classIds = matchingClasses.map(c => c._id);
			
			const searchConditions = [
				{ tieuDe: searchRegex },
				{ moTa: searchRegex }
			];
			if (classIds.length > 0) {
				searchConditions.push({ lop: { $in: classIds } });
			}
			
			if (filter.lop) {
				// Nếu đã có filter lop (từ giaoVien), kết hợp với search
				filter.$and = [
					{ lop: filter.lop },
					{ $or: searchConditions }
				];
				delete filter.lop;
			} else {
				filter.$or = searchConditions;
			}
		}

		if (req.user && req.user.vaiTro === 'hocSinh') {
			const Class = require('../models/Lop');

			const child = await Child.findById(req.user.id || req.user._id).select('_id');

			if (!child) {
				return res.json({
					success: true,
					data: {
						games: [],
						pagination: {
							total: 0,
							page: parseInt(page),
							limit: parseInt(limit),
							pages: 0
						}
					}
				});
			}

			// Lấy các lớp có học sinh này
			const classes = await Class.find({ hocSinh: child._id }).select('troChoi');
			const gameIds = Array.from(new Set(
				classes.flatMap(c => (c.troChoi || []).map(id => id.toString()))
			));

			// Nếu lớp không có trò chơi → trả về rỗng
			if (gameIds.length === 0) {
				return res.json({
					success: true,
					data: {
						games: [],
						pagination: {
							total: 0,
							page: parseInt(page),
							limit: parseInt(limit),
							pages: 0
						}
					}
				});
			}

			filter._id = { $in: gameIds };
		}
		// Admin xem tất cả (không filter theo lớp hoặc học sinh)

		const games = await Game.find(filter)
			.populate({
				path: 'lop',
				select: 'tenLop maLop',
				populate: {
					path: 'giaoVien',
					select: 'hoTen email'
				}
			})
			.populate('nguoiTao', 'hoTen email')
			.sort({ createdAt: -1 })
			.limit(parseInt(limit))
			.skip((parseInt(page) - 1) * parseInt(limit));

		const total = await Game.countDocuments(filter);

		// Normalize URLs trong games (bao gồm cả nested fields)
		// Convert Mongoose documents thành plain objects trước khi normalize
		const gamesPlain = games.map(g => {
			if (g.toObject) return g.toObject();
			if (typeof g.toJSON === 'function') return g.toJSON();
			return g;
		});
		const normalizedGames = normalizeUrlsInArray(gamesPlain, [
			'imageUrl', 'anhDaiDien', 'mediaUrl', 'tepKetQua', 'resultImage', 
			'originalImage', 'outlineImage', 'phuongTien', 'anhGoc', 'duongDan',
			'anhVien', 'amThanh', 'image', 'url', 'path', 'file', 'filename'
		]);
		
		// Nếu game có anhDaiDien hoặc imageUrl là null (path local cũ), thử tìm Cloudinary URL trong các field khác
		normalizedGames.forEach(game => {
			if (!game.anhDaiDien && !game.imageUrl) {
				// Tìm trong duLieu.cauHoi[].phuongTien
				if (game.duLieu && game.duLieu.cauHoi && Array.isArray(game.duLieu.cauHoi)) {
					for (const cauHoi of game.duLieu.cauHoi) {
						if (cauHoi.phuongTien && (cauHoi.phuongTien.startsWith('http://') || cauHoi.phuongTien.startsWith('https://'))) {
							game.anhDaiDien = cauHoi.phuongTien;
							game.imageUrl = cauHoi.phuongTien;
							break;
						}
					}
				}
				// Tìm trong data.questions[].mediaUrl
				if (!game.anhDaiDien && game.data && game.data.questions && Array.isArray(game.data.questions)) {
					for (const question of game.data.questions) {
						if (question.mediaUrl && (question.mediaUrl.startsWith('http://') || question.mediaUrl.startsWith('https://'))) {
							game.anhDaiDien = question.mediaUrl;
							game.imageUrl = question.mediaUrl;
							break;
						}
					}
				}
				// Tìm trong data.originalImage hoặc data.coloringData.outlineImage
				if (!game.anhDaiDien && game.data) {
					if (game.data.originalImage && (game.data.originalImage.startsWith('http://') || game.data.originalImage.startsWith('https://'))) {
						game.anhDaiDien = game.data.originalImage;
						game.imageUrl = game.data.originalImage;
					} else if (game.data.coloringData && game.data.coloringData.outlineImage && 
					           (game.data.coloringData.outlineImage.startsWith('http://') || game.data.coloringData.outlineImage.startsWith('https://'))) {
						game.anhDaiDien = game.data.coloringData.outlineImage;
						game.imageUrl = game.data.coloringData.outlineImage;
					}
				}
			}
		});

		res.json({
			success: true,
			data: {
				games: normalizedGames,
				pagination: {
					total,
					page: parseInt(page),
					limit: parseInt(limit),
					pages: Math.ceil(total / parseInt(limit))
				}
			}
		});
	} catch (e) {
		next(e);
	}
};

const getGameById = async (req, res, next) => {
	try {
		const game = await Game.findById(req.params.id);
		if (!game) return res.status(404).json({ success: false, message: 'Game not found' });
		
		// Normalize URLs trong game (bao gồm cả nested fields)
		// Sử dụng toObject() để convert Mongoose document thành plain object
		const gameObj = game.toObject ? game.toObject() : (typeof game.toJSON === 'function' ? game.toJSON() : game);
		
		// Normalize với tất cả các URL field names có thể có
		// Bao gồm cả các field trong nested objects: duLieu.cauHoi[].phuongTien, duLieu.vatPham[].anhDaiDien, etc.
		const normalizedGame = normalizeUrlsInObject(gameObj, [
			'imageUrl', 'anhDaiDien', 'mediaUrl', 'tepKetQua', 'resultImage', 
			'originalImage', 'outlineImage', 'phuongTien', 'anhGoc', 'duongDan',
			'anhVien', 'amThanh', 'image', 'url', 'path', 'file', 'filename'
		]);
		
		// Nếu anhDaiDien hoặc imageUrl là null (path local cũ), thử tìm Cloudinary URL trong các field khác
		if (!normalizedGame.anhDaiDien && !normalizedGame.imageUrl) {
			// Tìm trong duLieu.cauHoi[].phuongTien
			if (normalizedGame.duLieu && normalizedGame.duLieu.cauHoi && Array.isArray(normalizedGame.duLieu.cauHoi)) {
				for (const cauHoi of normalizedGame.duLieu.cauHoi) {
					if (cauHoi.phuongTien && (cauHoi.phuongTien.startsWith('http://') || cauHoi.phuongTien.startsWith('https://'))) {
						normalizedGame.anhDaiDien = cauHoi.phuongTien;
						normalizedGame.imageUrl = cauHoi.phuongTien;
						break;
					}
				}
			}
			// Tìm trong data.questions[].mediaUrl
			if (!normalizedGame.anhDaiDien && normalizedGame.data && normalizedGame.data.questions && Array.isArray(normalizedGame.data.questions)) {
				for (const question of normalizedGame.data.questions) {
					if (question.mediaUrl && (question.mediaUrl.startsWith('http://') || question.mediaUrl.startsWith('https://'))) {
						normalizedGame.anhDaiDien = question.mediaUrl;
						normalizedGame.imageUrl = question.mediaUrl;
						break;
					}
				}
			}
			// Tìm trong data.originalImage hoặc data.coloringData.outlineImage
			if (!normalizedGame.anhDaiDien && normalizedGame.data) {
				if (normalizedGame.data.originalImage && (normalizedGame.data.originalImage.startsWith('http://') || normalizedGame.data.originalImage.startsWith('https://'))) {
					normalizedGame.anhDaiDien = normalizedGame.data.originalImage;
					normalizedGame.imageUrl = normalizedGame.data.originalImage;
				} else if (normalizedGame.data.coloringData && normalizedGame.data.coloringData.outlineImage && 
				           (normalizedGame.data.coloringData.outlineImage.startsWith('http://') || normalizedGame.data.coloringData.outlineImage.startsWith('https://'))) {
					normalizedGame.anhDaiDien = normalizedGame.data.coloringData.outlineImage;
					normalizedGame.imageUrl = normalizedGame.data.coloringData.outlineImage;
				}
			}
		}
		
		res.json({ success: true, data: normalizedGame });
	} catch (e) {
		next(e);
	}
};

const createGame = async (req, res, next) => {
	try {
		
		const schema = Joi.object({
			ma: Joi.string().required(),
			loai: Joi.string().valid('toMau', 'xepHinh', 'ghepDoi', 'doan').required(),
			tieuDe: Joi.string().required(),
			moTa: Joi.string().optional(),
			danhMuc: Joi.string().valid('chuCai', 'so', 'mauSac', 'hanhDong').required(),
			capDo: Joi.string().valid('coBan', 'trungBinh', 'nangCao').optional(),
			duLieu: Joi.object({
				huongDan: Joi.string().optional(),
				vatPham: Joi.array().items(Joi.object({
					id: Joi.string().optional(),
					anhDaiDien: Joi.string().optional(),
					vanBan: Joi.string().optional(),
					amThanh: Joi.string().optional(),
					viTri: Joi.object({
						x: Joi.number().optional(),
						y: Joi.number().optional()
					}).optional()
				})).optional(),
				diemSo: Joi.object({
					diemMoiVatPham: Joi.number().optional(),
					diemThoiGian: Joi.number().optional(),
					diemToiDa: Joi.number().optional()
				}).optional(),
				manhXepHinh: Joi.array().items(Joi.object({
					id: Joi.string().optional(),
					anhDaiDien: Joi.string().optional(),
					viTriDung: Joi.object({
						x: Joi.number().optional(),
						y: Joi.number().optional()
					}).optional()
				})).optional(),
				cauHoi: Joi.array().items(Joi.object({
					id: Joi.string().optional(),
					anhDaiDien: Joi.string().optional(),
					phuongTien: Joi.string().optional(),
					loaiPhuongTien: Joi.string().valid('anh', 'video', 'gif').optional(),
					cauHoi: Joi.string().optional(),
					phuongAn: Joi.array().items(Joi.string()).optional(),
					dapAnDung: Joi.string().optional(),
					giaiThich: Joi.string().optional()
				})).optional(),
				anhGoc: Joi.string().optional(),
				manh: Joi.array().optional(),
				hang: Joi.number().optional(),
				cot: Joi.number().optional(),
				duLieuToMau: Joi.object({
					anhVien: Joi.string().optional(),
					mauGợiY: Joi.array().items(Joi.string()).optional(),
					vungMau: Joi.array().items(Joi.object({
						id: Joi.string().optional(),
						duongDan: Joi.string().optional(),
						mauGợiY: Joi.string().optional()
					})).optional()
				}).optional(),
				capGhepDoi: Joi.array().items(Joi.object({
					id: Joi.string().optional(),
					vanBan: Joi.string().optional(),
					anhDaiDien: Joi.string().optional(),
					amThanh: Joi.string().optional(),
					viTri: Joi.object({
						x: Joi.number().optional(),
						y: Joi.number().optional()
					}).optional()
				})).optional()
			}).optional(),
			anhDaiDien: Joi.string().optional(),
			thoiGianUocTinh: Joi.number().optional(),
			doTuoi: Joi.object({
				toiThieu: Joi.number().optional(),
				toiDa: Joi.number().optional()
			}).optional(),
			lop: Joi.array().items(Joi.string()).optional()
		}).unknown(true);

		const gameData = await schema.validateAsync(req.body);
		
		// Thêm nguoiTao nếu có user đăng nhập
		if (req.user) {
			gameData.nguoiTao = req.user.id || req.user._id;
		}
		
		const game = await Game.create(gameData);
		
		// Nếu có lớp, thêm game vào lớp
		if (gameData.lop && gameData.lop.length > 0) {
			const Class = require('../models/Lop');
			for (const classId of gameData.lop) {
				await Class.findByIdAndUpdate(classId, { $addToSet: { troChoi: game._id } });
			}
		}
		
		res.status(201).json({ success: true, data: game });
	} catch (e) {
		next(e);
	}
};

const updateGame = async (req, res, next) => {
	try {
		const schema = Joi.object({
			tieuDe: Joi.string().optional(),
			moTa: Joi.string().optional(),
			danhMuc: Joi.string().valid('chuCai', 'so', 'mauSac', 'hanhDong').optional(),
			capDo: Joi.string().valid('coBan', 'trungBinh', 'nangCao').optional(),
			duLieu: Joi.object().optional(),
			anhDaiDien: Joi.string().optional(),
			thoiGianUocTinh: Joi.number().optional(),
			doTuoi: Joi.object({
				toiThieu: Joi.number().optional(),
				toiDa: Joi.number().optional()
			}).optional(),
			isActive: Joi.boolean().optional()
		});

		const updateData = await schema.validateAsync(req.body);
		const game = await Game.findByIdAndUpdate(
			req.params.id,
			updateData,
			{ new: true }
		);

		if (!game) {
			return res.status(404).json({ success: false, message: 'Game not found' });
		}

		res.json({ success: true, data: game });
	} catch (e) {
		next(e);
	}
};

const deleteGame = async (req, res, next) => {
	try {
		const game = await Game.findById(req.params.id);
		if (!game) {
			return res.status(404).json({ success: false, message: 'Game not found' });
		}
		
		if (req.user.vaiTro === 'giaoVien') {
			const gameCreatorId = game.nguoiTao?.toString() || game.nguoiTao;
			const userId = req.user.id?.toString() || req.user._id?.toString() || req.user.id;
			if (gameCreatorId !== userId) {
				return res.status(403).json({ 
					success: false, 
					message: 'Bạn chỉ có thể xóa game do chính mình tạo ra' 
				});
			}
		}
		
		await Game.findByIdAndDelete(req.params.id);
		res.json({ success: true, message: 'Game deleted successfully' });
	} catch (e) {
		next(e);
	}
};

const uploadPuzzleImage = async (req, res, next) => {
	try {
		if (!req.file) {
			return res.status(400).json({ success: false, message: 'No image uploaded' });
		}
		let sharp;
		try {
			sharp = require('sharp');
		} catch (err) {
			console.warn('Sharp not available on this platform');
		}
		const { rows = 3, cols = 3 } = req.body;
		const pieces = [];
		if (!sharp) {
			return res.status(501).json({ success: false, message: 'Sharp not available on this platform' });
		}
		const image = sharp(req.file.buffer);
		const metadata = await image.metadata();
		
		if (!metadata.width || !metadata.height) {
			return res.status(400).json({ success: false, message: 'Cannot read image dimensions' });
		}
		
		const pieceWidth = Math.floor(metadata.width / cols);
		const pieceHeight = Math.floor(metadata.height / rows);
		
		// Validate piece dimensions
		if (pieceWidth <= 0 || pieceHeight <= 0) {
			return res.status(400).json({ 
				success: false, 
				message: `Image too small for ${rows}x${cols} puzzle. Minimum size: ${cols * 100}x${rows * 100} pixels` 
			});
		}
		
		// Ensure extract area doesn't exceed image bounds
		if (pieceWidth * cols > metadata.width || pieceHeight * rows > metadata.height) {
			return res.status(400).json({ 
				success: false, 
				message: 'Puzzle dimensions exceed image size' 
			});
		}

		// Upload original image to Cloudinary
		const resourceType = getResourceType(req.file.mimetype);
		const originalUpload = await uploadToCloudinary(
			req.file.buffer,
			'games',
			resourceType
		);

		for (let row = 0; row < rows; row++) {
			for (let col = 0; col < cols; col++) {
				const pieceId = `piece_${row}_${col}`;
				
				try {
					const left = col * pieceWidth;
					const top = row * pieceHeight;
					
					// Validate extract area bounds
					if (left + pieceWidth > metadata.width || top + pieceHeight > metadata.height) {
						throw new Error(`Extract area exceeds image bounds: left=${left}, top=${top}, width=${pieceWidth}, height=${pieceHeight}, image=${metadata.width}x${metadata.height}`);
					}

					// Extract piece to buffer
					const pieceBuffer = await image
						.clone()
						.extract({
							left: left,
							top: top,
							width: pieceWidth,
							height: pieceHeight
						})
						.jpeg()
						.toBuffer();

					// Upload piece to Cloudinary
					const pieceUpload = await uploadToCloudinary(
						pieceBuffer,
						'games/pieces',
						'image',
						`piece_${Date.now()}_${row}_${col}`
					);

					pieces.push({
						id: pieceId,
						imageUrl: pieceUpload.secure_url,
						correctPosition: {
							x: left,
							y: top
						}
					});
				} catch (extractError) {
					console.error(`Error extracting piece ${pieceId}:`, extractError);
					throw new Error(`Failed to extract puzzle piece ${pieceId}: ${extractError.message}`);
				}
			}
		}

		res.json({
			success: true,
			data: {
				originalImage: originalUpload.secure_url,
				pieces: pieces,
				rows: parseInt(rows),
				cols: parseInt(cols)
			}
		});
	} catch (e) {
		next(e);
	}
};

const uploadGuessImage = async (req, res, next) => {
	try {
		if (!req.file) {
			return res.status(400).json({ success: false, message: 'No image uploaded' });
		}

		const resourceType = getResourceType(req.file.mimetype);
		const uploadResult = await uploadToCloudinary(
			req.file.buffer,
			'games',
			resourceType
		);

		res.json({
			success: true,
			data: {
				imageUrl: uploadResult.secure_url,
				filename: uploadResult.public_id
			}
		});
	} catch (e) {
		next(e);
	}
};
// câp nhật kết quả gmae 
const playGame = async (req, res, next) => {
	try {
		const schema = Joi.object({
			childId: Joi.string().required(),
			gameKey: Joi.string().required(),
			score: Joi.number().required(),
			timeSpent: Joi.number().optional(),
			answers: Joi.array().items(Joi.object({
				questionId: Joi.string().required(),
				answer: Joi.string().required(),
				isCorrect: Joi.boolean().required()
			})).optional()
		});

		const { childId, gameKey, score, timeSpent, answers } = await schema.validateAsync(req.body);
		// Kiểm tra quyền: nếu là phụ huynh thì phải là phụ huynh của trẻ, nếu là học sinh thì childId phải = user.id
		let child;
		if (req.user.vaiTro === 'hocSinh') {
			child = await Child.findById(req.user.id || req.user._id);
		} else {
			child = await Child.findOne({ _id: childId, phuHuynh: req.user.id });
		}
		if (!child) return res.status(404).json({ success: false, message: 'Child not found' });

		const game = await Game.findOne({ key: gameKey });
		if (!game) return res.status(404).json({ success: false, message: 'Game not found' });

		child.progress.games.push({
			gameKey,
			score,
			timeSpent: timeSpent || 0,
			answers: answers || [],
			completedAt: new Date()
		});

		await child.save();

		const achievements = [];
		if (score >= 90) achievements.push('excellent');
		if (score >= 80) achievements.push('good');
		if (score >= 70) achievements.push('pass');

		res.json({
			success: true,
			data: {
				score,
				achievements,
				message: score >= 80 ? 'Tuyệt vời!' : score >= 60 ? 'Tốt lắm!' : 'Cố gắng thêm nhé!'
			}
		});
	} catch (e) {
		next(e);
	}
};

const createColoringGame = async (req, res, next) => {
	try {
		
		const schema = Joi.object({
			title: Joi.string().required(),
			description: Joi.string().optional(),
			category: Joi.string().valid('letter', 'number', 'color', 'action').optional(),
			level: Joi.string().valid('beginner', 'intermediate', 'advanced').optional(),
			suggestedColors: Joi.array().items(Joi.string().pattern(/^#[0-9A-F]{6}$/i)).optional(),
			estimatedTime: Joi.number().optional()
		});

		if (req.body.suggestedColors && typeof req.body.suggestedColors === 'string') {
			try {
				req.body.suggestedColors = JSON.parse(req.body.suggestedColors);
			} catch (e) {
			}
		}
		
		const gameData = await schema.validateAsync(req.body);
		
		if (!req.file) {
			return res.status(400).json({ success: false, message: 'Outline image is required' });
		}

		const key = `coloring_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`;
		
		// Upload to Cloudinary
		let imageUrl;
		try {
			const resourceType = getResourceType(req.file.mimetype);
			const uploadResult = await uploadToCloudinary(
				req.file.buffer,
				'games',
				resourceType
			);
			imageUrl = uploadResult.secure_url;
		} catch (uploadError) {
			console.error('Upload coloring image error:', uploadError);
			const config = checkConfiguration();
			console.error('Cloudinary config status:', config);
			return res.status(500).json({ 
				success: false, 
				message: `Lỗi khi upload ảnh lên Cloudinary: ${uploadError.message}`,
				debug: process.env.NODE_ENV === 'development' ? {
					configStatus: config,
					error: uploadError.message
				} : undefined
			});
		}
		
		const gameDataToCreate = {
			key,
			type: 'coloring',
			title: gameData.title,
			description: gameData.description,
			level: gameData.level || 'beginner',
			imageUrl: imageUrl,
			estimatedTime: gameData.estimatedTime || 10,
			data: {
				coloringData: {
					outlineImage: imageUrl,
					suggestedColors: gameData.suggestedColors || ['#FF6B6B', '#4ECDC4', '#45B7D1', '#96CEB4', '#FFEAA7'],
					colorAreas: []
				}
			}
		};
		
		if (gameData.category) {
			gameDataToCreate.category = gameData.category;
		}
		
		const game = await Game.create(gameDataToCreate);

		res.status(201).json({ success: true, data: game });
	} catch (e) {
		next(e);
	}
};

const createPuzzleGame = async (req, res, next) => {
	try {
		
		const schema = Joi.object({
			title: Joi.string().required(),
			description: Joi.string().optional(),
			category: Joi.string().valid('letter', 'number', 'color', 'action').optional(),
			level: Joi.string().valid('beginner', 'intermediate', 'advanced').optional(),
			rows: Joi.number().min(2).max(5).required(),
			cols: Joi.number().min(2).max(5).required(),
			estimatedTime: Joi.number().optional()
		});

		const gameData = await schema.validateAsync(req.body);
		
		if (!req.file) {
			return res.status(400).json({ success: false, message: 'Original image is required' });
		}

		const key = `puzzle_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`;
		
		// Upload to Cloudinary
		const resourceType = getResourceType(req.file.mimetype);
		const uploadResult = await uploadToCloudinary(
			req.file.buffer,
			'games',
			resourceType
		);
		const imageUrl = uploadResult.secure_url;
		
		const gameDataToCreate = {
			key,
			type: 'puzzle',
			title: gameData.title,
			description: gameData.description,
			level: gameData.level || 'beginner',
			imageUrl: imageUrl,
			estimatedTime: gameData.estimatedTime || 15,
			data: {
				originalImage: imageUrl,
				rows: gameData.rows,
				cols: gameData.cols,
				puzzlePieces: []
			}
		};
		
		if (gameData.category) {
			gameDataToCreate.category = gameData.category;
		}
		
		const game = await Game.create(gameDataToCreate);

		res.status(201).json({ success: true, data: game });
	} catch (e) {
		next(e);
	}
};

const createMatchingGame = async (req, res, next) => {
	try {
		
		const schema = Joi.object({
			title: Joi.string().required(),
			description: Joi.string().optional(),
			category: Joi.string().valid('letter', 'number', 'color', 'action').optional(),
			level: Joi.string().valid('beginner', 'intermediate', 'advanced').optional(),
			pairs: Joi.array().items(Joi.object({
				text: Joi.string().required(),
				imageUrl: Joi.string().optional()
			})).min(2).required(),
			estimatedTime: Joi.number().optional()
		});

		const gameData = await schema.validateAsync(req.body);
		
		const key = `matching_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`;
		
		const processedPairs = await Promise.all(
			gameData.pairs.map(async (pair, index) => {
				const pairData = {
					id: `pair_${index}`,
					text: pair.text,
					imageUrl: pair.imageUrl || null,
					position: { x: 0, y: 0 }
				};
				return pairData;
			})
		);
		
		const gameDataToCreate = {
			key,
			type: 'matching',
			title: gameData.title,
			description: gameData.description,
			level: gameData.level || 'beginner',
			imageUrl: processedPairs[0]?.imageUrl || null,
			estimatedTime: gameData.estimatedTime || 10,
			data: {
				matchingPairs: processedPairs
			}
		};
		
		if (gameData.category) {
			gameDataToCreate.category = gameData.category;
		}
		
		const game = await Game.create(gameDataToCreate);

		res.status(201).json({ success: true, data: game });
	} catch (e) {
		next(e);
	}
};

const createGuessingGame = async (req, res, next) => {
	try {
		let questionsData = [];
		if (req.body.questions) {
			try {
				questionsData = typeof req.body.questions === 'string' 
					? JSON.parse(req.body.questions) 
					: req.body.questions;
				
				questionsData = questionsData.map(q => ({
					...q,
					explanation: q.explanation && q.explanation.trim() ? q.explanation : undefined
				}));
			} catch (e) {
				return res.status(400).json({ 
					success: false, 
					message: 'Invalid questions format: ' + e.message 
				});
			}
		}

		const schema = Joi.object({
			title: Joi.string().required(),
			description: Joi.string().optional().allow('', null),
			category: Joi.string().valid('letter', 'number', 'color', 'action').optional(),
			level: Joi.string().valid('beginner', 'intermediate', 'advanced').optional(),
			questions: Joi.array().items(Joi.object({
				options: Joi.array().items(Joi.string().min(1)).length(4).required(),
				correctAnswer: Joi.string().min(1).required(),
				explanation: Joi.string().optional().allow('', null)
			})).min(1).required(),
			estimatedTime: Joi.number().optional()
		});

		const bodyData = { ...req.body };
		if (bodyData.estimatedTime) {
			bodyData.estimatedTime = parseFloat(bodyData.estimatedTime);
		}

		const gameData = await schema.validateAsync({
			...bodyData,
			questions: questionsData
		});
		
		if (!req.files || req.files.length === 0) {
			return res.status(400).json({ success: false, message: 'Ít nhất một file media (image/video/gif) là bắt buộc' });
		}

		if (req.files.length !== gameData.questions.length) {
			return res.status(400).json({ 
				success: false, 
				message: `Số lượng file (${req.files.length}) phải khớp với số lượng câu hỏi (${gameData.questions.length})` 
			});
		}

		const key = `guessing_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`;
		
		const processedQuestions = await Promise.all(
			gameData.questions.map(async (question, index) => {
				const file = req.files[index];
				let mediaType = 'image';
				
				if (file.mimetype.startsWith('video/')) {
					mediaType = 'video';
				} else if (file.mimetype === 'image/gif') {
					mediaType = 'gif';
				}
				
				// Upload to Cloudinary
				const resourceType = getResourceType(file.mimetype);
				const uploadResult = await uploadToCloudinary(
					file.buffer,
					'games',
					resourceType
				);
				
				return {
					id: `question_${index}`,
					mediaUrl: uploadResult.secure_url,
					mediaType: mediaType,
					imageUrl: mediaType === 'image' ? uploadResult.secure_url : null,
					options: question.options,
					correctAnswer: question.correctAnswer,
					explanation: question.explanation || ''
				};
			})
		);
		
		const gameDataToCreate = {
			key,
			type: 'guessing',
			title: gameData.title,
			description: gameData.description,
			level: gameData.level || 'beginner',
			imageUrl: processedQuestions[0]?.mediaUrl || null,
			estimatedTime: gameData.estimatedTime || 10,
			data: {
				questions: processedQuestions
			}
		};
		
		if (gameData.category) {
			gameDataToCreate.category = gameData.category;
		}
		
		const game = await Game.create(gameDataToCreate);

		res.status(201).json({ success: true, data: game });
	} catch (e) {
		next(e);
	}
};

const saveGameResult = async (req, res, next) => {
	try {
		const logBody = { ...req.body };
		if (logBody.resultImageBase64 && logBody.resultImageBase64.length > 100) {
			logBody.resultImageBase64 = logBody.resultImageBase64.substring(0, 100) + '... (truncated)';
		}
		console.log('[saveGameResult] Request body:', JSON.stringify(logBody, null, 2));
		
		const { resultData, ...bodyWithoutResultData } = req.body;
		
		const schema = Joi.object({
			gameId: Joi.string().required(),
			userId: Joi.string().required(),
			score: Joi.number().min(0).max(100).required(),
			timeSpent: Joi.number().min(0).required(),
			gameType: Joi.string().valid('coloring', 'puzzle', 'matching', 'guessing').required()
		});

		const validatedData = await schema.validateAsync(bodyWithoutResultData, { allowUnknown: true, stripUnknown: false });
		
		const resultData_final = {
			...validatedData,
			resultData: resultData
		};

		let savedResultImage = null;
		
		if (req.body.resultImageBase64) {
			try {
				const base64String = req.body.resultImageBase64;
				const matches = base64String.match(/^data:(.+);base64,(.+)$/);
				const data = matches ? matches[2] : base64String;
				const buffer = Buffer.from(data, 'base64');
				
				// Upload to Cloudinary
				const uploadResult = await uploadToCloudinary(
					buffer,
					'tomau/ketqua',
					'image',
					`ketqua_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`
				);
				savedResultImage = uploadResult.secure_url;
				console.log('[saveGameResult] Đã lưu ảnh tô màu từ base64 lên Cloudinary:', {
					url: uploadResult.secure_url,
					public_id: uploadResult.public_id,
					size: buffer.length
				});
			} catch (imgErr) {
				console.error('[saveGameResult] Lỗi khi lưu ảnh từ base64:', imgErr);
			}
		}
		else if (req.body.resultImageUrl || req.body.imageUrl) {
			try {
				const imageUrl = req.body.resultImageUrl || req.body.imageUrl;
				
				// Nếu đã là Cloudinary URL hoặc HTTP/HTTPS URL, giữ nguyên
				if (imageUrl.startsWith('http://') || imageUrl.startsWith('https://')) {
					savedResultImage = imageUrl;
					console.log('[saveGameResult] Lưu URL ảnh:', imageUrl);
				}
				// Nếu là đường dẫn local cũ, giữ nguyên để tương thích ngược
				else {
					savedResultImage = imageUrl;
					console.log('[saveGameResult] Lưu đường dẫn ảnh:', imageUrl);
				}
			} catch (imgErr) {
				console.error('[saveGameResult] Lỗi khi xử lý URL ảnh:', imgErr);
			}
		}
		
		if (!savedResultImage) {
			console.log('[saveGameResult] Không có ảnh trong request body');
		}
		
		const Progress = require('../models/TienDo');
		const Game = require('../models/TroChoi');
		const Child = require('../models/TreEm');
		const game = await Game.findById(resultData_final.gameId);

		if (!game) {
			return res.status(404).json({
				success: false,
				message: 'Không tìm thấy trò chơi'
			});
		}

		let childId = resultData_final.userId;
		if (req.user.vaiTro === 'hocSinh') {
			const childRecord = await Child.findById(req.user.id || req.user._id);
			if (!childRecord) {
				return res.status(404).json({ success: false, message: 'Không tìm thấy hồ sơ học sinh' });
			}
			childId = childRecord._id.toString();
		}

		const rawAnswers = resultData_final.resultData?.answers || [];
		
		const normalizedAnswers = rawAnswers.map((answer, index) => {
			let exerciseId = answer.exerciseId || answer.questionId || answer.id;
			
			if (!exerciseId || exerciseId.trim() === '') {
				exerciseId = `question_${index}`;
			}
			
			exerciseId = String(exerciseId).trim() || `question_${index}`;
			
			const normalized = {
				exerciseId: exerciseId,
				answer: String(answer.answer || '').trim(),
				isCorrect: Boolean(answer.isCorrect)
			};
			
			return normalized;
		});
		
		const invalidAnswers = normalizedAnswers.filter(a => !a.exerciseId || a.exerciseId.trim() === '');
		if (invalidAnswers.length > 0) {
			return res.status(400).json({
				success: false,
				message: 'Một số câu trả lời không hợp lệ: thiếu exerciseId'
			});
		}

		const progressData = {
			treEm: childId,
			troChoi: resultData_final.gameId,
			loai: 'troChoi',
			trangThai: 'hoanThanh',
			diemSo: resultData_final.score,
			thoiGianDaDung: resultData_final.timeSpent,
			ngayHoanThanh: new Date(),
			cauTraLoi: normalizedAnswers.map(a => ({
				idBaiTap: a.exerciseId,
				cauTraLoi: a.answer,
				dung: a.isCorrect
			})),
			soLanThu: 1,
			trangThaiChamDiem: 'chuaCham',
			diemGiaoVien: null
		};

		if (req.file) {
			// Upload to Cloudinary
			const resourceType = getResourceType(req.file.mimetype);
			const uploadResult = await uploadToCloudinary(
				req.file.buffer,
				'tomau/ketqua',
				resourceType,
				`ketqua_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`
			);
			progressData.tepKetQua = uploadResult.secure_url;
			console.log('[saveGameResult] Đã lưu ảnh từ file upload lên Cloudinary:', uploadResult.secure_url);
		} else if (savedResultImage) {
			progressData.tepKetQua = savedResultImage;
			console.log('[saveGameResult] Đã lưu ảnh:', savedResultImage);
		} else {
			console.log('[saveGameResult] Cảnh báo: Không có ảnh kết quả được lưu');
		}
		if (resultData_final.resultData) {
			progressData.duLieuKetQua = resultData_final.resultData;
		}

		const existingProgress = await Progress.findOne({
			treEm: childId,
			troChoi: resultData_final.gameId,
			loai: 'troChoi'
		});
		
		if (existingProgress) {
			return res.status(400).json({
				success: false,
				message: 'Học sinh đã nộp kết quả, chỉ được làm 1 lần'
			});
		}

		console.log('[saveGameResult] Lưu progress với dữ liệu:', {
			childId: childId,
			gameId: resultData_final.gameId,
			gameType: resultData_final.gameType,
			hasResultImage: !!progressData.tepKetQua,
			resultImagePath: progressData.tepKetQua || 'null',
			score: progressData.diemSo,
			gradingStatus: progressData.trangThaiChamDiem
		});

		const progress = new Progress(progressData);
		await progress.save();
		
		console.log('[saveGameResult] Đã lưu progress thành công:', {
			progressId: progress._id.toString(),
			tepKetQua: progress.tepKetQua || 'null',
			timestamp: new Date().toISOString()
		});
		
		res.json({
			success: true,
			data: {
				message: 'Kết quả đã được lưu thành công!',
				score: resultData_final.score,
				achievements: [],
				progressId: progress._id,
				resultImage: progress.tepKetQua || null
			}
		});
	} catch (e) {
		next(e);
	}
};

const getGameResults = async (req, res, next) => {
	try {
		const { gameId } = req.params;
		const Class = require('../models/Lop');
		const Progress = require('../models/TienDo');

		console.log('[getGameResults] API được gọi:', {
			gameId,
			userRole: req.user?.vaiTro || 'unknown',
			userId: (req.user?.id || req.user?._id || '').toString(),
			timestamp: new Date().toISOString()
		});

		const game = await Game.findById(gameId).populate('lop', 'tenLop maLop giaoVien hocSinh');
		if (!game) {
			return res.status(404).json({ success: false, message: 'Không tìm thấy trò chơi' });
		}

		console.log('[getGameResults] Game tìm thấy:', {
			gameId: game._id.toString(),
			gameTitle: game.tieuDe || game.title || '',
			gameType: game.loai || game.type || ''
		});

		if (req.user.vaiTro === 'giaoVien') {
			const teacherClasses = await Class.find({ giaoVien: req.user.id || req.user._id });
			const teacherClassIds = teacherClasses.map(c => c._id.toString());
			const gameClassIds = (game.lop || []).map(c => c._id ? c._id.toString() : c.toString());
			const hasAccess = gameClassIds.some(id => teacherClassIds.includes(id));
			if (!hasAccess && game.nguoiTao?.toString() !== (req.user.id || req.user._id)?.toString()) {
				return res.status(403).json({ success: false, message: 'Bạn không có quyền xem kết quả trò chơi này' });
			}
		}

		const classIds = (game.lop || []).map(c => c._id || c);
		const allStudents = [];

		for (const classId of classIds) {
			const classData = await Class.findById(classId).populate('hocSinh', 'hoTen ngaySinh gioiTinh anhDaiDien');
			if (classData && classData.hocSinh && classData.hocSinh.length > 0) {
				allStudents.push(...classData.hocSinh.map(student => ({
					studentId: student._id,
					studentName: student.hoTen,
					studentAvatar: student.anhDaiDien,
					classId: classId,
					className: classData.tenLop
				})));
			}
		}

		const studentIds = allStudents.map(s => s.studentId);
		const submittedProgress = await Progress.find({
			troChoi: gameId,
			treEm: { $in: studentIds },
			trangThai: 'hoanThanh',
			loai: 'troChoi'
		}).populate('treEm', 'hoTen ngaySinh gioiTinh anhDaiDien');

		const submittedStudentIds = new Set(submittedProgress.map(p => p.treEm._id.toString()));

		const questionMap = new Map();
		let questionCounter = 1;

		const addQuestionToMap = (id, text, correct) => {
			if (!id) return;
			const key = id.toString();
			const label = `Câu ${questionCounter}`;
			questionMap.set(key, {
				label,
				text: text || label,
				correctAnswer: correct
			});
			questionCounter += 1;
		};

		if (game.duLieu && Array.isArray(game.duLieu.cauHoi)) {
			game.duLieu.cauHoi.forEach(q => addQuestionToMap(q.id, q.cauHoi, q.dapAnDung));
		}

		if (game.data && Array.isArray(game.data.questions)) {
			game.data.questions.forEach(q => addQuestionToMap(q.id || q._id, q.question || q.cauHoi, q.correctAnswer || q.dapAnDung));
		}

		const isColoringGame = game.loai === 'toMau' || game.type === 'coloring';

		// Sử dụng normalizeUrl từ urlHelper
		const getImageUrl = (filePath) => normalizeUrl(filePath);

		const submittedStudents = allStudents
			.filter(s => submittedStudentIds.has(s.studentId.toString()))
			.map(student => {
				const progress = submittedProgress.find(p => p.treEm._id.toString() === student.studentId.toString());

				if (isColoringGame && progress && progress.tepKetQua) {
					const logData = {
						time: new Date().toISOString(),
						gameId: game._id.toString(),
						gameTitle: game.tieuDe || game.title || '',
						gameType: game.loai || game.type || '',
						studentId: student.studentId.toString(),
						studentName: student.studentName || '',
						progressId: progress._id.toString(),
						resultImagePath: progress.tepKetQua,
						resultImageUrl: getImageUrl(progress.tepKetQua),
						hasImage: !!progress.tepKetQua
					};

					if (req.user && req.user.vaiTro === 'giaoVien') {
						logData.teacherId = (req.user.id || req.user._id || '').toString();
						logData.teacherName = req.user.hoTen || req.user.name || '';
						console.log('[ColoringViewLog] Giáo viên xem bài tô màu:', JSON.stringify(logData, null, 2));
					} else {
						console.log('[ColoringViewLog] Xem bài tô màu (không phải giáo viên):', JSON.stringify(logData, null, 2));
					}
				}

				const resultImageUrl = progress && progress.tepKetQua ? normalizeUrl(progress.tepKetQua) : null;

				return {
					studentId: student.studentId,
					studentName: student.studentName,
					studentAvatar: normalizeUrl(student.studentAvatar),
					classId: student.classId,
					className: student.className,
					score: progress.diemSo || 0,
					progressId: progress._id,
					teacherScore: typeof progress.diemGiaoVien === 'number' ? progress.diemGiaoVien : null,
					gradingStatus: progress.trangThaiChamDiem || 'chuaCham',
					timeSpent: progress.thoiGianDaDung || 0,
					completedAt: progress.ngayHoanThanh || progress.updatedAt,
					attempts: progress.soLanThu || 1,
					resultImage: resultImageUrl,
					resultImagePath: progress.tepKetQua || null,
					answers: (progress.cauTraLoi || []).map((answer, idx) => {
						const qInfo = questionMap.get(answer.idBaiTap);
						const fallbackLabel = `Câu ${idx + 1}`;
						return {
							exerciseId: answer.idBaiTap,
							displayId: qInfo?.label || fallbackLabel,
							questionLabel: qInfo?.label || fallbackLabel,
							questionText: qInfo?.text || '',
							correctAnswer: qInfo?.correctAnswer || '',
							answer: answer.cauTraLoi,
							isCorrect: answer.dung
						};
					})
				};
			});

		const notSubmittedStudents = allStudents.filter(s => !submittedStudentIds.has(s.studentId.toString()));

		res.json({
			success: true,
			data: {
				game: {
					id: game._id,
					title: game.tieuDe,
					description: game.moTa,
					category: game.danhMuc,
					type: game.loai,
					classes: game.lop || []
				},
				submittedStudents,
				notSubmittedStudents,
				summary: {
					totalStudents: allStudents.length,
					submittedCount: submittedStudents.length,
					notSubmittedCount: notSubmittedStudents.length,
					averageScore: submittedStudents.length > 0
						? Math.round(submittedStudents.reduce((sum, s) => {
							const score = typeof s.teacherScore === 'number' ? s.teacherScore : s.score;
							return sum + score;
						}, 0) / submittedStudents.length)
						: 0
				}
			}
		});
	} catch (e) {
		next(e);
	}
};

const exportGameResultsReport = async (req, res, next) => {
	try {
		const { gameId } = req.params;
		const Progress = require('../models/TienDo');
		const Class = require('../models/Lop');

		if (!req.user || req.user.vaiTro !== 'giaoVien') {
			return res.status(403).json({
				success: false,
				message: 'Chỉ giáo viên mới được xuất báo cáo kết quả trò chơi'
			});
		}

		const game = await Game.findById(gameId).populate('lop', 'tenLop maLop giaoVien hocSinh');
		if (!game) {
			return res.status(404).json({ success: false, message: 'Không tìm thấy trò chơi' });
		}

		const teacherClasses = await Class.find({ giaoVien: req.user.id || req.user._id }).select('_id');
		const teacherClassIds = teacherClasses.map(c => c._id.toString());
		const gameClassIds = (game.lop || []).map(c => (c._id || c).toString());
		const hasAccess = gameClassIds.some(id => teacherClassIds.includes(id));
		if (!hasAccess && game.nguoiTao?.toString() !== (req.user.id || req.user._id)?.toString()) {
			return res.status(403).json({
				success: false,
				message: 'Bạn không có quyền xem kết quả trò chơi này'
			});
		}

		const allStudents = [];
		for (const classId of gameClassIds) {
			const classData = await Class.findById(classId).populate('hocSinh', 'hoTen anhDaiDien');
			if (classData && classData.hocSinh && classData.hocSinh.length > 0) {
				allStudents.push(...classData.hocSinh.map(student => ({
					studentId: student._id,
					studentName: student.hoTen,
					className: classData.tenLop
				})));
			}
		}

		const studentIds = allStudents.map(s => s.studentId);
		const submittedProgress = await Progress.find({
			troChoi: gameId,
			treEm: { $in: studentIds },
			trangThai: 'hoanThanh',
			loai: 'troChoi'
		}).populate('treEm', 'hoTen');

		const submittedMap = new Map(
			submittedProgress.map(p => [p.treEm._id.toString(), p])
		);

		const isColoringGame = game.loai === 'toMau';
		
		const results = allStudents.map(s => {
			const p = submittedMap.get(s.studentId.toString());
			const teacherScore = p && typeof p.diemGiaoVien === 'number' ? p.diemGiaoVien : null;
			const systemScore = p && p.trangThai === 'hoanThanh' ? (p.diemSo || 0) : 0;
			
			let score = 0;
			if (p && p.trangThai === 'hoanThanh') {
				if (isColoringGame) {
					score = teacherScore !== null ? teacherScore : systemScore;
				} else {
					score = systemScore;
				}
			}
			
			return {
				studentName: s.studentName,
				className: s.className,
				score,
				teacherScore: isColoringGame ? teacherScore : undefined,
				timeSpent: p && p.trangThai === 'hoanThanh' ? (p.thoiGianDaDung || 0) : 0
			};
		});

		const submittedCount = results.filter(r => r.timeSpent > 0).length;
		const summary = {
			totalStudents: allStudents.length,
			submittedCount: submittedCount,
			notSubmittedCount: allStudents.length - submittedCount,
			averageScore: allStudents.length > 0
				? Math.round(results.reduce((sum, s) => sum + (s.score || 0), 0) / allStudents.length)
				: 0
		};

		const outputDir = path.join(__dirname, '..', '..', 'uploads', 'reports');
		const { filePath, fileName, fileUrl } = await generateItemResultReportPdf({
			item: {
				title: game.tieuDe || game.title || 'Trò chơi',
				description: game.moTa || game.description || '',
				type: game.loai || game.type || '',
				category: game.danhMuc || game.category || ''
			},
			summary,
			results,
			outputDir
		});

		res.json({
			success: true,
			data: {
				message: 'Đã tạo file báo cáo PDF',
				fileName,
				fileUrl: fileUrl || `/uploads/reports/${fileName}`
			}
		});
	} catch (e) {
		next(e);
	}
};

// Giáo viên gửi báo cáo PDF kết quả trò chơi về email (có thể tạo lại file)
const sendGameResultsReportEmail = async (req, res, next) => {
	try {
		const { gameId } = req.params;
		const Progress = require('../models/TienDo');
		const Class = require('../models/Lop');

		if (!req.user || req.user.vaiTro !== 'giaoVien') {
			return res.status(403).json({
				success: false,
				message: 'Chỉ giáo viên mới được gửi báo cáo kết quả trò chơi'
			});
		}

		const teacher = await User.findById(req.user.id || req.user._id).select('email hoTen');
		if (!teacher || !teacher.email) {
			return res.status(400).json({
				success: false,
				message: 'Tài khoản giáo viên chưa có email, không thể gửi báo cáo'
			});
		}

		const game = await Game.findById(gameId).populate('lop', 'tenLop maLop giaoVien hocSinh');
		if (!game) {
			return res.status(404).json({ success: false, message: 'Không tìm thấy trò chơi' });
		}

		const teacherClasses = await Class.find({ giaoVien: req.user.id || req.user._id }).select('_id');
		const teacherClassIds = teacherClasses.map(c => c._id.toString());
		const gameClassIds = (game.lop || []).map(c => (c._id || c).toString());
		const hasAccess = gameClassIds.some(id => teacherClassIds.includes(id));
		if (!hasAccess && game.nguoiTao?.toString() !== (req.user.id || req.user._id)?.toString()) {
			return res.status(403).json({
				success: false,
				message: 'Bạn không có quyền xem kết quả trò chơi này'
			});
		}

		const allStudents = [];
		for (const classId of gameClassIds) {
			const classData = await Class.findById(classId).populate('hocSinh', 'hoTen anhDaiDien');
			if (classData && classData.hocSinh && classData.hocSinh.length > 0) {
				allStudents.push(...classData.hocSinh.map(student => ({
					studentId: student._id,
					studentName: student.hoTen,
					className: classData.tenLop
				})));
			}
		}

		const studentIds = allStudents.map(s => s.studentId);
		const submittedProgress = await Progress.find({
			troChoi: gameId,
			treEm: { $in: studentIds },
			trangThai: 'hoanThanh',
			loai: 'troChoi'
		}).populate('treEm', 'hoTen');

		const submittedMap = new Map(
			submittedProgress.map(p => [p.treEm._id.toString(), p])
		);

		const isColoringGame = game.loai === 'toMau';
		
		const results = allStudents.map(s => {
			const p = submittedMap.get(s.studentId.toString());
			const teacherScore = p && typeof p.diemGiaoVien === 'number' ? p.diemGiaoVien : null;
			const systemScore = p && p.trangThai === 'hoanThanh' ? (p.diemSo || 0) : 0;
			
			let score = 0;
			if (p && p.trangThai === 'hoanThanh') {
				if (isColoringGame) {
					score = teacherScore !== null ? teacherScore : systemScore;
				} else {
					score = systemScore;
				}
			}
			
			return {
				studentName: s.studentName,
				className: s.className,
				score,
				teacherScore: isColoringGame ? teacherScore : undefined,
				timeSpent: p && p.trangThai === 'hoanThanh' ? (p.thoiGianDaDung || 0) : 0
			};
		});

		const submittedCount = results.filter(r => r.timeSpent > 0).length;
		const summary = {
			totalStudents: allStudents.length,
			submittedCount: submittedCount,
			notSubmittedCount: allStudents.length - submittedCount,
			averageScore: allStudents.length > 0
				? Math.round(results.reduce((sum, s) => sum + (s.score || 0), 0) / allStudents.length)
				: 0
		};

		const outputDir = path.join(__dirname, '..', '..', 'uploads', 'reports');
		const { filePath, fileName, fileUrl } = await generateItemResultReportPdf({
			item: {
				title: game.tieuDe || game.title || 'Trò chơi',
				description: game.moTa || game.description || '',
				type: game.loai || game.type || '',
				category: game.danhMuc || game.category || ''
			},
			summary,
			results,
			outputDir
		});

		await sendReportEmail({
			to: teacher.email,
			subject: `Báo cáo kết quả trò chơi: ${game.tieuDe || game.title || ''}`,
			html: `
				<p>Xin chào ${teacher.hoTen || 'thầy/cô'},</p>
				<p>Hệ thống gửi kèm báo cáo kết quả trò chơi <strong>${game.tieuDe || game.title || ''}</strong>.</p>
				<ul>
					<li>Tổng số học sinh: ${summary.totalStudents}</li>
					<li>Đã nộp: ${summary.submittedCount}</li>
					<li>Chưa nộp: ${summary.notSubmittedCount}</li>
					<li>Điểm trung bình: ${summary.averageScore}%</li>
				</ul>
				<p>Trân trọng.</p>
			`,
			pdfPath: filePath, // filePath giờ là Cloudinary URL hoặc local path
			pdfName: fileName,
			pdfUrl: fileUrl // Thêm URL để email service có thể sử dụng
		});

		res.json({
			success: true,
			data: {
				message: 'Đã tạo và gửi báo cáo PDF tới email giáo viên',
				fileName
			}
		});
	} catch (e) {
		next(e);
	}
};

const getGameHistory = async (req, res, next) => {
	try {
		const { childId } = req.params;
		const { limit = 20, page = 1 } = req.query;
		const Progress = require('../models/TienDo');
		let targetChildId = childId;

		// Tìm Child với _id = childId (vì Child._id = User học sinh._id)
		const childDoc = await Child.findById(childId).select('_id');
		if (!childDoc) {
			// Nếu không tìm thấy Child, trả về rỗng
			return res.json({
				success: true,
				data: {
					history: [],
					pagination: {
						total: 0,
						page: parseInt(page),
						limit: parseInt(limit),
						pages: 0
					}
				}
			});
		}
		
		const progress = await Progress.find({ 
			treEm: targetChildId, 
			trangThai: 'hoanThanh',
			loai: 'troChoi'
		})
		.populate('troChoi', 'tieuDe loai danhMuc capDo anhDaiDien')
		.sort({ ngayHoanThanh: -1 })
		.limit(parseInt(limit))
		.skip((parseInt(page) - 1) * parseInt(limit));
		
		const total = await Progress.countDocuments({ 
			treEm: targetChildId, 
			trangThai: 'hoanThanh',
			loai: 'troChoi'
		});
		
		const responseData = { 
			success: true,
			data: {
				history: progress.map(p => {
					const historyItem = {
						id: p._id,
						game: p.troChoi ? {
							id: p.troChoi._id,
							title: p.troChoi.tieuDe,
							type: p.troChoi.loai,
							category: p.troChoi.danhMuc,
							level: p.troChoi.capDo,
							imageUrl: normalizeUrl(p.troChoi.anhDaiDien)
						} : null,
						score: p.diemSo,
						teacherScore: typeof p.diemGiaoVien === 'number' ? p.diemGiaoVien : null,
						gradingStatus: p.trangThaiChamDiem || 'chuaCham',
						resultImage: normalizeUrl(p.tepKetQua),
						timeSpent: p.thoiGianDaDung,
						completedAt: p.ngayHoanThanh || p.createdAt,
						answers: p.cauTraLoi || []
					};
					return normalizeUrlsInObject(historyItem, ['imageUrl', 'resultImage']);
				}),
				pagination: {
					page: parseInt(page),
					limit: parseInt(limit),
					total,
					pages: Math.ceil(total / parseInt(limit))
				}
			}
		};
		
		res.json(responseData);
	} catch (e) {
		next(e);
	}
};

// Giáo viên chấm điểm kết quả trò chơi (ví dụ game tô màu)
const gradeGameResult = async (req, res, next) => {
	try {
		const Progress = require('../models/TienDo');
		const Class = require('../models/Lop');

		if (!req.user || req.user.vaiTro !== 'giaoVien') {
			return res.status(403).json({
				success: false,
				message: 'Chỉ giáo viên mới được chấm điểm trò chơi'
			});
		}

		const { progressId } = req.params;

		const schema = Joi.object({
			teacherScore: Joi.number().min(0).max(100).required(),
			comment: Joi.string().allow('', null)
		});

		const { teacherScore, comment } = await schema.validateAsync(req.body);

		const progress = await Progress.findById(progressId).populate('troChoi');
		if (!progress || !progress.troChoi) {
			return res.status(404).json({
				success: false,
				message: 'Không tìm thấy kết quả trò chơi để chấm'
			});
		}

		// Kiểm tra quyền: giáo viên phải là GV của lớp có gán trò chơi này, hoặc là người tạo trò chơi
		const game = progress.troChoi;
		const teacherId = (req.user.id || req.user._id).toString();

		let hasAccess = false;
		if (game.lop && game.lop.length > 0) {
			const teacherClasses = await Class.find({ giaoVien: teacherId }).select('_id');
			const teacherClassIds = teacherClasses.map(c => c._id.toString());
			const gameClassIds = (game.lop || []).map(c => c._id ? c._id.toString() : c.toString());
			hasAccess = gameClassIds.some(id => teacherClassIds.includes(id));
		}

		if (!hasAccess && game.nguoiTao && game.nguoiTao.toString() === teacherId) {
			hasAccess = true;
		}

		if (!hasAccess) {
			return res.status(403).json({
				success: false,
				message: 'Bạn không có quyền chấm điểm kết quả này'
			});
		}

		progress.diemGiaoVien = teacherScore;
		progress.trangThaiChamDiem = 'daCham';
		if (typeof comment === 'string') {
			progress.ghiChu = comment;
		}

		await progress.save();

		return res.json({
			success: true,
			data: {
				progressId: progress._id,
				teacherScore: progress.diemGiaoVien,
				status: progress.trangThaiChamDiem
			}
		});
	} catch (e) {
		next(e);
	}
};

const scanQRCode = async (req, res, next) => {
	try {
		const { qrData } = req.body;
		if (!qrData) {
			return res.status(400).json({ success: false, message: 'QR data is required' });
		}

		let parsedData;
		try {
			parsedData = JSON.parse(qrData);
		} catch (e) {
			return res.status(400).json({ success: false, message: 'Invalid QR code format' });
		}

		if (parsedData.type !== 'game' || !parsedData.id) {
			return res.status(400).json({ success: false, message: 'Invalid QR code type' });
		}

		const game = await Game.findById(parsedData.id).populate('lop', 'tenLop hocSinh');
		if (!game) {
			return res.status(404).json({ success: false, message: 'Game not found' });
		}

		if (!req.user || req.user.vaiTro !== 'hocSinh') {
			return res.status(403).json({ success: false, message: 'Only students can scan QR codes' });
		}

		const student = await Child.findOne({
			$or: [
				{ _id: req.user.id || req.user._id },
				{ phuHuynh: req.user.id || req.user._id }
			]
		});
		if (!student) {
			return res.status(404).json({ success: false, message: 'Student not found' });
		}

		if (game.lop && game.lop.length > 0) {
			const hasAccess = game.lop.some((classItem) => {
				const classObj = typeof classItem === 'object' ? classItem : { _id: classItem };
				const students = classObj.hocSinh || [];
				return students.some((s) => {
					const studentId = typeof s === 'object' ? (s._id || s) : s;
					return studentId.toString() === student._id.toString();
				});
			});

			if (!hasAccess) {
				return res.status(403).json({ success: false, message: 'You do not have access to this game' });
			}
		}

		res.json({ success: true, data: { game, studentId: student._id } });
	} catch (e) {
		next(e);
	}
};

module.exports = {
	listGames,
	getGameById,
	createGame,
	updateGame,
	deleteGame,
	uploadPuzzleImage,
	uploadGuessImage,
	playGame,
	upload,
	createColoringGame,
	createPuzzleGame,
	createMatchingGame,
	createGuessingGame,
	saveGameResult,
	getGameHistory,
	getGameResults,
	gradeGameResult,
	exportGameResultsReport,
	sendGameResultsReportEmail,
	scanQRCode
};