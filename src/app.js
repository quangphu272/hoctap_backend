// ⚠️ QUAN TRỌNG: dotenv.config() phải được gọi TRƯỚC mọi require khác
const dotenv = require('dotenv');
const path = require('path');
const fs = require('fs');

// Tìm file .env ở thư mục gốc (cùng cấp với package.json)
const envPath = path.join(__dirname, '..', '.env');
const result = dotenv.config({ path: envPath });

if (result.error) {
	console.warn('⚠️  Warning: Could not load .env file:', result.error.message);
	console.warn('   Looking for .env at:', envPath);
	if (!fs.existsSync(envPath)) {
		console.warn('   File .env does not exist at this location.');
		console.warn('   Please create .env file in the project root directory.');
	}
} else {
	console.log('✓ Loaded .env file successfully');
}

const express = require('express');
const morgan = require('morgan');
const cors = require('cors');
const helmet = require('helmet');
const cookieParser = require('cookie-parser');

const { connectDatabase } = require('./config/db');
const errorHandler = require('./middleware/error');
const apiRoutes = require('./routes');
const { setupSwagger } = require('./docs/swagger');

connectDatabase();

const app = express();

/* =========================
   SECURITY
========================= */
app.use(helmet());

/* =========================
   CORS CONFIG (FIXED)
========================= */
const allowedOrigins = process.env.ALLOWED_ORIGINS
	? process.env.ALLOWED_ORIGINS.split(',').map(o => o.trim())
	: [
			'http://localhost:8081',
			'https://do-an-fe-iota.vercel.app'
	  ];

const corsOptions = {
	origin: function (origin, callback) {
		if (!origin) return callback(null, true); // Postman / server-to-server

		if (allowedOrigins.includes(origin)) {
			return callback(null, true);
		}

		return callback(new Error('Not allowed by CORS'));
	},
	credentials: true,
	methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
	allowedHeaders: ['Content-Type', 'Authorization']
};

app.use(cors(corsOptions));
app.options('*', cors(corsOptions)); // ⭐ QUAN TRỌNG: preflight OPTIONS

/* =========================
   BODY PARSER
========================= */
app.use(express.json());
app.use(express.urlencoded({ extended: true }));

/* =========================
   COOKIE
========================= */
app.use(cookieParser(process.env.COOKIE_SECRET || 'cookie'));

/* =========================
   LOGGER
========================= */
if (process.env.NODE_ENV !== 'test') {
	app.use(morgan('dev'));
}

/* =========================
   SWAGGER
========================= */
setupSwagger(app);

/* =========================
   ROUTES
========================= */
app.use('/api', apiRoutes);

/* =========================
   STATIC FILES
========================= */
// Middleware để xử lý các request đến /uploads/ (file cũ có thể không còn tồn tại)
app.use('/uploads', (req, res, next) => {
	// Log để debug
	console.warn(`⚠️  Request to local file: ${req.path} - File may not exist (migrated to Cloudinary)`);
	
	// Vẫn cố gắng serve file static nếu tồn tại (tương thích ngược)
	const staticMiddleware = express.static(path.join(__dirname, '../uploads'), {
		fallthrough: false
	});
	
	staticMiddleware(req, res, (err) => {
		if (err) {
			// File không tồn tại - có thể đã được migrate lên Cloudinary
			console.warn(`File not found: ${req.path} - This file may have been migrated to Cloudinary`);
			return res.status(404).json({
				success: false,
				message: 'File not found. This file may have been migrated to Cloudinary.',
				path: req.path
			});
		}
		next();
	});
});

/* =========================
   ERROR HANDLER
========================= */
app.use(errorHandler);

module.exports = app;
