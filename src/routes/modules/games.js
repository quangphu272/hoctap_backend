const express = require('express');
const { authenticate, authorize } = require('../../middleware/auth');
const { 
	listGames, 
	getGameById, 
	playGame, 
	createGame, 
	updateGame, 
	deleteGame,
	uploadPuzzleImage,
	uploadGuessImage,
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
} = require('../../controllers/gameController');
const { checkConfiguration } = require('../../config/cloudinary');
const router = express.Router();
router.use(authenticate);

// Endpoint debug Cloudinary (chỉ trong development)
if (process.env.NODE_ENV === 'development') {
	router.get('/debug/cloudinary-config', (req, res) => {
		const config = checkConfiguration();
		res.json({
			success: true,
			config: config,
			message: config.isConfigured 
				? 'Cloudinary đã được cấu hình đúng' 
				: 'Cloudinary chưa được cấu hình. Kiểm tra file .env',
			envCheck: {
				hasCloudName: !!process.env.CLOUDINARY_CLOUD_NAME,
				hasApiKey: !!process.env.CLOUDINARY_API_KEY,
				hasApiSecret: !!process.env.CLOUDINARY_API_SECRET
			}
		});
	});
}
 
router.get('/', listGames);
router.get('/:id', getGameById);

router.post(
	'/:id/play', 
	authorize(['parent', 'child', 'phuHuynh', 'hocSinh', 'admin']), 
	playGame
);

router.post('/', authorize(['giaoVien']), createGame);
router.put('/:id', authorize(['admin', 'giaoVien']), updateGame);
router.delete('/:id', authorize(['admin', 'giaoVien']), deleteGame);
router.post('/upload/puzzle', authorize(['giaoVien']), upload.single('image'), uploadPuzzleImage);
router.post('/upload/guess', authorize(['giaoVien']), upload.single('image'), uploadGuessImage);
router.post('/create/coloring', authorize(['admin']), upload.single('outlineImage'), createColoringGame);
router.post('/create/puzzle', authorize(['admin']), upload.single('originalImage'), createPuzzleGame);
router.post('/create/matching', authorize(['admin']), createMatchingGame);
router.post('/create/guessing', authorize(['admin']), upload.array('media', 20), createGuessingGame);
router.post(
	'/result', 
	authorize(['parent', 'child', 'phuHuynh', 'hocSinh', 'admin']), 
	upload.single('resultImage'), 
	saveGameResult
);
router.post(
	'/results/:progressId/grade',
	authorize(['giaoVien']),
	gradeGameResult
);
router.get(
	'/child/:childId/history', 
	authorize(['parent', 'child', 'phuHuynh', 'hocSinh', 'admin']), 
	getGameHistory
);
router.get('/:gameId/results', authorize(['admin', 'giaoVien']), getGameResults);
router.get('/:gameId/results/export/pdf', authorize(['giaoVien']), exportGameResultsReport);
router.get('/:gameId/results/send-email', authorize(['giaoVien']), sendGameResultsReportEmail);
router.post('/scan-qr', authorize(['hocSinh']), scanQRCode);

module.exports = router;