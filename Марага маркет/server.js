const express = require('express');
const sqlite3 = require('sqlite3').verbose();
const path = require('path');
const cors = require('cors');
const bcrypt = require('bcryptjs');
const multer = require('multer');
const { v4: uuidv4 } = require('uuid');
const fs = require('fs');

const app = express();
const PORT = process.env.PORT || 3000;

// Middleware
app.use(cors());
app.use(express.json());
app.use(express.urlencoded({ extended: true }));
app.use(express.static('public'));

// Настройка загрузки файлов
const storage = multer.diskStorage({
    destination: (req, file, cb) => {
        const uploadDir = path.join(__dirname, 'public/uploads');
        if (!fs.existsSync(uploadDir)) {
            fs.mkdirSync(uploadDir, { recursive: true });
        }
        cb(null, uploadDir);
    },
    filename: (req, file, cb) => {
        const uniqueName = uuidv4() + path.extname(file.originalname);
        cb(null, uniqueName);
    }
});
const upload = multer({ storage: storage, limits: { fileSize: 5 * 1024 * 1024 } });

// Подключение к базе данных
const db = new sqlite3.Database(path.join(__dirname, 'database.sqlite'), (err) => {
    if (err) {
        console.error('Ошибка подключения к БД:', err);
    } else {
        console.log('✅ Подключено к SQLite базе данных');
        initDatabase();
    }
});

// Инициализация таблиц
function initDatabase() {
    // Таблица пользователей
    db.run(`CREATE TABLE IF NOT EXISTS users (
        id TEXT PRIMARY KEY,
        username TEXT NOT NULL,
        email TEXT UNIQUE NOT NULL,
        password TEXT NOT NULL,
        phone TEXT,
        city TEXT,
        bio TEXT,
        isAdmin INTEGER DEFAULT 0,
        provider TEXT DEFAULT 'email',
        createdAt INTEGER
    )`);

    // Таблица объявлений
    db.run(`CREATE TABLE IF NOT EXISTS listings (
        id TEXT PRIMARY KEY,
        title TEXT NOT NULL,
        category TEXT NOT NULL,
        price INTEGER NOT NULL,
        description TEXT,
        condition TEXT,
        photos TEXT,
        authorId TEXT NOT NULL,
        authorName TEXT NOT NULL,
        authorPhone TEXT,
        authorCity TEXT,
        createdAt INTEGER,
        FOREIGN KEY (authorId) REFERENCES users(id)
    )`);

    // Таблица чатов
    db.run(`CREATE TABLE IF NOT EXISTS chats (
        id TEXT PRIMARY KEY,
        participants TEXT,
        lastMessage TEXT,
        updatedAt INTEGER
    )`);

    // Таблица сообщений
    db.run(`CREATE TABLE IF NOT EXISTS messages (
        id TEXT PRIMARY KEY,
        chatId TEXT NOT NULL,
        senderId TEXT NOT NULL,
        senderName TEXT NOT NULL,
        text TEXT NOT NULL,
        timestamp INTEGER,
        FOREIGN KEY (chatId) REFERENCES chats(id)
    )`);

    // Создание тестового администратора
    const adminPassword = bcrypt.hashSync('admin123', 10);
    db.get('SELECT * FROM users WHERE email = ?', ['admin@maraga.ru'], (err, row) => {
        if (!row) {
            db.run(`INSERT INTO users (id, username, email, password, phone, isAdmin, createdAt) 
                    VALUES (?, ?, ?, ?, ?, ?, ?)`,
                ['admin1', 'Админ', 'admin@maraga.ru', adminPassword, '+7 999 123-45-67', 1, Date.now()]
            );
            console.log('✅ Создан тестовый администратор');
        }
    });
}

// ============ API РОУТЫ ============

// Регистрация
app.post('/api/register', async (req, res) => {
    const { username, email, password, phone, city } = req.body;
    
    if (!username || !email || !password) {
        return res.status(400).json({ error: 'Заполните обязательные поля' });
    }
    
    if (password.length < 6) {
        return res.status(400).json({ error: 'Пароль должен быть не менее 6 символов' });
    }
    
    db.get('SELECT * FROM users WHERE email = ?', [email], async (err, user) => {
        if (user) {
            return res.status(400).json({ error: 'Пользователь с таким email уже существует' });
        }
        
        const hashedPassword = bcrypt.hashSync(password, 10);
        const id = uuidv4();
        const isAdmin = (phone === '+79139072140' || phone === '79139072140');
        
        db.run(`INSERT INTO users (id, username, email, password, phone, city, isAdmin, createdAt, provider) 
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
            [id, username, email, hashedPassword, phone || '', city || '', isAdmin ? 1 : 0, Date.now(), 'email'],
            (err) => {
                if (err) {
                    return res.status(500).json({ error: 'Ошибка регистрации' });
                }
                res.json({ success: true, userId: id, username, isAdmin });
            }
        );
    });
});

// Вход
app.post('/api/login', (req, res) => {
    const { email, password } = req.body;
    
    db.get('SELECT * FROM users WHERE email = ? OR phone = ?', [email, email], (err, user) => {
        if (!user) {
            return res.status(400).json({ error: 'Пользователь не найден' });
        }
        
        if (!bcrypt.compareSync(password, user.password)) {
            return res.status(400).json({ error: 'Неверный пароль' });
        }
        
        res.json({
            success: true,
            user: {
                id: user.id,
                username: user.username,
                email: user.email,
                phone: user.phone,
                city: user.city,
                bio: user.bio,
                isAdmin: user.isAdmin === 1
            }
        });
    });
});

// Получение всех объявлений
app.get('/api/listings', (req, res) => {
    const { category, search, minPrice, maxPrice } = req.query;
    let sql = 'SELECT * FROM listings';
    let params = [];
    let conditions = [];
    
    if (category && category !== 'all') {
        conditions.push('category = ?');
        params.push(category);
    }
    if (search) {
        conditions.push('(title LIKE ? OR description LIKE ?)');
        params.push(`%${search}%`, `%${search}%`);
    }
    if (minPrice) {
        conditions.push('price >= ?');
        params.push(minPrice);
    }
    if (maxPrice) {
        conditions.push('price <= ?');
        params.push(maxPrice);
    }
    
    if (conditions.length > 0) {
        sql += ' WHERE ' + conditions.join(' AND ');
    }
    sql += ' ORDER BY createdAt DESC';
    
    db.all(sql, params, (err, rows) => {
        if (err) {
            return res.status(500).json({ error: err.message });
        }
        // Парсим photos из JSON
        rows.forEach(row => {
            if (row.photos) {
                try {
                    row.photos = JSON.parse(row.photos);
                } catch(e) {
                    row.photos = [];
                }
            } else {
                row.photos = [];
            }
        });
        res.json(rows);
    });
});

// Получение одного объявления
app.get('/api/listing/:id', (req, res) => {
    db.get('SELECT * FROM listings WHERE id = ?', [req.params.id], (err, row) => {
        if (err || !row) {
            return res.status(404).json({ error: 'Объявление не найдено' });
        }
        if (row.photos) {
            try {
                row.photos = JSON.parse(row.photos);
            } catch(e) {
                row.photos = [];
            }
        }
        res.json(row);
    });
});

// Создание объявления с фото
app.post('/api/listing', upload.array('photos', 10), (req, res) => {
    const { title, category, price, description, condition, authorId, authorName, authorPhone, authorCity } = req.body;
    
    if (!title || !price || !authorId) {
        return res.status(400).json({ error: 'Заполните обязательные поля' });
    }
    
    const photos = req.files ? req.files.map(f => `/uploads/${f.filename}`) : [];
    const id = uuidv4();
    
    db.run(`INSERT INTO listings (id, title, category, price, description, condition, photos, authorId, authorName, authorPhone, authorCity, createdAt)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [id, title, category, price, description, condition, JSON.stringify(photos), authorId, authorName, authorPhone || '', authorCity || '', Date.now()],
        (err) => {
            if (err) {
                return res.status(500).json({ error: err.message });
            }
            res.json({ success: true, id, photos });
        }
    );
});

// Обновление объявления
app.put('/api/listing/:id', upload.array('photos', 10), (req, res) => {
    const { title, category, price, description, condition, authorId } = req.body;
    const listingId = req.params.id;
    
    // Сначала получаем существующие фото
    db.get('SELECT photos FROM listings WHERE id = ? AND authorId = ?', [listingId, authorId], (err, row) => {
        if (err || !row) {
            return res.status(404).json({ error: 'Объявление не найдено или нет прав' });
        }
        
        let existingPhotos = [];
        try {
            existingPhotos = JSON.parse(row.photos || '[]');
        } catch(e) {}
        
        const newPhotos = req.files ? req.files.map(f => `/uploads/${f.filename}`) : [];
        const allPhotos = [...existingPhotos, ...newPhotos];
        
        db.run(`UPDATE listings SET title=?, category=?, price=?, description=?, condition=?, photos=? WHERE id=? AND authorId=?`,
            [title, category, price, description, condition, JSON.stringify(allPhotos), listingId, authorId],
            (err) => {
                if (err) {
                    return res.status(500).json({ error: err.message });
                }
                res.json({ success: true });
            }
        );
    });
});

// Удаление объявления
app.delete('/api/listing/:id', (req, res) => {
    const { authorId, isAdmin } = req.body;
    let sql = 'DELETE FROM listings WHERE id = ?';
    let params = [req.params.id];
    
    if (!isAdmin) {
        sql += ' AND authorId = ?';
        params.push(authorId);
    }
    
    db.run(sql, params, function(err) {
        if (err) {
            return res.status(500).json({ error: err.message });
        }
        if (this.changes === 0) {
            return res.status(403).json({ error: 'Нет прав на удаление' });
        }
        res.json({ success: true });
    });
});

// Получение чатов пользователя
app.get('/api/chats/:userId', (req, res) => {
    db.all(`SELECT * FROM chats WHERE participants LIKE ? ORDER BY updatedAt DESC`, [`%${req.params.userId}%`], (err, chats) => {
        if (err) {
            return res.status(500).json({ error: err.message });
        }
        res.json(chats);
    });
});

// Получение сообщений чата
app.get('/api/messages/:chatId', (req, res) => {
    db.all('SELECT * FROM messages WHERE chatId = ? ORDER BY timestamp ASC', [req.params.chatId], (err, messages) => {
        if (err) {
            return res.status(500).json({ error: err.message });
        }
        res.json(messages);
    });
});

// Отправка сообщения
app.post('/api/message', (req, res) => {
    const { chatId, senderId, senderName, text, receiverId } = req.body;
    const messageId = uuidv4();
    const timestamp = Date.now();
    
    // Создаем чат, если его нет
    let finalChatId = chatId;
    if (!chatId) {
        finalChatId = [senderId, receiverId].sort().join('_');
        db.get('SELECT * FROM chats WHERE id = ?', [finalChatId], (err, chat) => {
            if (!chat) {
                db.run(`INSERT INTO chats (id, participants, updatedAt) VALUES (?, ?, ?)`,
                    [finalChatId, JSON.stringify([senderId, receiverId]), timestamp]);
            }
            sendMessage();
        });
    } else {
        sendMessage();
    }
    
    function sendMessage() {
        db.run(`INSERT INTO messages (id, chatId, senderId, senderName, text, timestamp)
                VALUES (?, ?, ?, ?, ?, ?)`,
            [messageId, finalChatId, senderId, senderName, text, timestamp],
            (err) => {
                if (err) {
                    return res.status(500).json({ error: err.message });
                }
                db.run(`UPDATE chats SET lastMessage = ?, updatedAt = ? WHERE id = ?`,
                    [text, timestamp, finalChatId]);
                res.json({ success: true, chatId: finalChatId, messageId });
            }
        );
    }
});

// Получение пользователя по ID
app.get('/api/user/:id', (req, res) => {
    db.get('SELECT id, username, email, phone, city, bio, isAdmin FROM users WHERE id = ?', [req.params.id], (err, user) => {
        if (err || !user) {
            return res.status(404).json({ error: 'Пользователь не найден' });
        }
        res.json(user);
    });
});

// Обновление профиля
app.put('/api/user/:id', (req, res) => {
    const { username, email, phone, city, bio } = req.body;
    db.run(`UPDATE users SET username=?, email=?, phone=?, city=?, bio=? WHERE id=?`,
        [username, email, phone, city, bio, req.params.id],
        (err) => {
            if (err) {
                return res.status(500).json({ error: err.message });
            }
            res.json({ success: true });
        }
    );
});

// Получение всех пользователей (только для админа)
app.get('/api/admin/users', (req, res) => {
    const { isAdmin } = req.query;
    if (isAdmin !== 'true') {
        return res.status(403).json({ error: 'Доступ запрещен' });
    }
    db.all('SELECT id, username, email, phone, city, isAdmin FROM users', [], (err, users) => {
        res.json(users);
    });
});

// Удаление пользователя (только для админа)
app.delete('/api/admin/user/:id', (req, res) => {
    const { isAdmin } = req.body;
    if (!isAdmin) {
        return res.status(403).json({ error: 'Доступ запрещен' });
    }
    db.run('DELETE FROM users WHERE id = ?', [req.params.id], (err) => {
        if (err) {
            return res.status(500).json({ error: err.message });
        }
        // Удаляем все объявления пользователя
        db.run('DELETE FROM listings WHERE authorId = ?', [req.params.id]);
        res.json({ success: true });
    });
});

// Запуск сервера
app.listen(PORT, () => {
    console.log(`🚀 Сервер запущен на http://localhost:${PORT}`);
    console.log(`📱 Откройте в браузере: http://localhost:${PORT}`);
});