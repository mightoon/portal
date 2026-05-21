const express = require('express');
const fs = require('fs');
const path = require('path');
const cookieParser = require('cookie-parser');
const bcrypt = require('bcryptjs');
const { v4: uuidv4 } = require('uuid');
const multer = require('multer');

const app = express();
const PORT = 3000;

// ===== 数据持久化 =====
const DATA_DIR = path.join(__dirname, 'data');
const USERS_FILE = path.join(DATA_DIR, 'users.json');
const SESSIONS_FILE = path.join(DATA_DIR, 'sessions.json');
const CARDS_FILE = path.join(DATA_DIR, 'cards.json');

if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });
// 初始化 cards.json（如不存在则从镜像模板复制）
if (!fs.existsSync(CARDS_FILE)) {
    const templatePath = path.join(__dirname, 'templates', 'cards.json');
    if (fs.existsSync(templatePath)) {
        fs.copyFileSync(templatePath, CARDS_FILE);
    } else {
        // 兜底：创建最小空结构
        writeJSON(CARDS_FILE, {
            "ai-apps": { tag: "AI INTELLIGENT APPS", title: "AI 智能应用", description: "", cards: [] },
            "ai-competition": { tag: "AI COMPETITION", title: "码上智能参赛作品", description: "", cards: [] }
        });
    }
}

function readJSON(file) {
    if (!fs.existsSync(file)) return {};
    try { return JSON.parse(fs.readFileSync(file, 'utf-8')); }
    catch { return {}; }
}
function writeJSON(file, data) {
    fs.writeFileSync(file, JSON.stringify(data, null, 2), 'utf-8');
}

// ===== Multer 图片上传 =====
// 先上传到临时位置
const tmpStorage = multer.diskStorage({
    destination: (req, file, cb) => cb(null, path.join(__dirname, 'images', '_tmp')),
    filename: (req, file, cb) => {
        const ext = path.extname(file.originalname).toLowerCase();
        cb(null, `${Date.now()}-${Math.random().toString(36).slice(2, 8)}${ext}`);
    }
});
const upload = multer({
    storage: tmpStorage,
    fileFilter: (req, file, cb) => {
        const allowed = ['.jpg', '.jpeg', '.png', '.gif', '.webp'];
        const ext = path.extname(file.originalname).toLowerCase();
        cb(null, allowed.includes(ext));
    },
    limits: { fileSize: 5 * 1024 * 1024 }
});

// 确保临时目录存在
const TMP_DIR = path.join(__dirname, 'images', '_tmp');
if (!fs.existsSync(TMP_DIR)) fs.mkdirSync(TMP_DIR, { recursive: true });

// 安全文件名：将标题转为安全文件名
function safeFilename(title) {
    return title
        .replace(/[<>:"/\\|?*\x00-\x1f]/g, '')  // 去掉非法字符
        .replace(/\s+/g, '_')                      // 空格转下划线
        .replace(/_{2,}/g, '_')                    // 多个下划线合并
        .replace(/^_|_$/g, '')                     // 去掉首尾下划线
        || 'untitled';
}

// ===== 中间件 =====
app.use(express.json());
app.use(cookieParser());
app.use(express.static(path.join(__dirname)));

// ===== 认证中间件 =====
function getUser(req, res, next) {
    const token = req.cookies.token;
    if (!token) { req.user = null; return next(); }
    const sessions = readJSON(SESSIONS_FILE);
    const userId = sessions[token];
    if (!userId) { req.user = null; return next(); }
    const users = readJSON(USERS_FILE);
    const user = users[userId];
    if (!user) { req.user = null; return next(); }
    req.user = { id: userId, username: user.username, email: user.email };
    next();
}

function requireAuth(req, res, next) {
    if (!req.user) return res.status(401).json({ error: '请先登录' });
    next();
}

// ===== 认证 API =====

app.post('/api/register', (req, res) => {
    const { username, email, password } = req.body;
    if (!username || !email || !password) return res.status(400).json({ error: '请填写所有字段' });
    if (username.length < 2 || username.length > 20) return res.status(400).json({ error: '用户名长度需在 2-20 个字符之间' });
    if (password.length < 6) return res.status(400).json({ error: '密码长度至少 6 个字符' });
    const users = readJSON(USERS_FILE);
    for (const id in users) {
        if (users[id].username === username) return res.status(409).json({ error: '用户名已存在' });
        if (users[id].email === email) return res.status(409).json({ error: '邮箱已被注册' });
    }
    const userId = uuidv4();
    const hashedPassword = bcrypt.hashSync(password, 10);
    users[userId] = { username, email, password: hashedPassword, createdAt: new Date().toISOString() };
    writeJSON(USERS_FILE, users);
    const token = uuidv4();
    const sessions = readJSON(SESSIONS_FILE);
    sessions[token] = userId;
    writeJSON(SESSIONS_FILE, sessions);
    res.cookie('token', token, { httpOnly: true, maxAge: 7 * 24 * 60 * 60 * 1000 });
    res.json({ success: true, user: { id: userId, username, email } });
});

app.post('/api/login', (req, res) => {
    const { username, password } = req.body;
    if (!username || !password) return res.status(400).json({ error: '请填写用户名和密码' });
    const users = readJSON(USERS_FILE);
    let matchedUser = null, matchedId = null;
    for (const id in users) {
        if (users[id].username === username) { matchedUser = users[id]; matchedId = id; break; }
    }
    if (!matchedUser || !bcrypt.compareSync(password, matchedUser.password)) return res.status(401).json({ error: '用户名或密码错误' });
    const token = uuidv4();
    const sessions = readJSON(SESSIONS_FILE);
    sessions[token] = matchedId;
    writeJSON(SESSIONS_FILE, sessions);
    res.cookie('token', token, { httpOnly: true, maxAge: 7 * 24 * 60 * 60 * 1000 });
    res.json({ success: true, user: { id: matchedId, username: matchedUser.username, email: matchedUser.email } });
});

app.get('/api/user', getUser, (req, res) => {
    if (!req.user) return res.status(401).json({ error: '未登录' });
    res.json({ user: req.user });
});

app.post('/api/logout', (req, res) => {
    const token = req.cookies.token;
    if (token) { const sessions = readJSON(SESSIONS_FILE); delete sessions[token]; writeJSON(SESSIONS_FILE, sessions); }
    res.clearCookie('token');
    res.json({ success: true });
});

// ===== 卡片 API =====

app.get('/api/cards', (req, res) => {
    const data = readJSON(CARDS_FILE);
    res.json(data);
});

app.put('/api/cards/:sectionId', getUser, requireAuth, (req, res) => {
    const { sectionId } = req.params;
    const { cards } = req.body;
    if (!Array.isArray(cards)) return res.status(400).json({ error: '无效的卡片数据' });
    const data = readJSON(CARDS_FILE);
    if (!data[sectionId]) return res.status(404).json({ error: '区域不存在' });
    // 确保每张卡片有 id
    cards.forEach((card, i) => {
        if (!card.id) card.id = uuidv4();
    });
    data[sectionId].cards = cards;
    writeJSON(CARDS_FILE, data);
    res.json({ success: true, cards: data[sectionId].cards });
});

// ===== 图片上传 API =====

app.post('/api/upload', getUser, requireAuth, upload.single('image'), (req, res) => {
    if (!req.file) return res.status(400).json({ error: '请选择图片' });
    const tmpPath = req.file.path;
    const title = req.body.title || '';
    const ext = path.extname(req.file.originalname).toLowerCase();

    if (title) {
        // 有标题：直接用标题命名移到 images/ 目录
        const baseName = safeFilename(title);
        let finalName = `${baseName}${ext}`;
        let finalPath = path.join(__dirname, 'images', finalName);
        // 避免重名
        let counter = 1;
        while (fs.existsSync(finalPath) && finalPath !== tmpPath) {
            finalName = `${baseName}_${counter}${ext}`;
            finalPath = path.join(__dirname, 'images', finalName);
            counter++;
        }
        fs.renameSync(tmpPath, finalPath);
        res.json({ path: `images/${finalName}` });
    } else {
        // 没有标题：先留在 _tmp，返回临时路径，后续通过 rename API 重命名
        const tmpRelative = `images/_tmp/${req.file.filename}`;
        res.json({ path: tmpRelative, temp: true });
    }
});

// 图片重命名 API（当标题填写/变更时调用）
app.post('/api/rename-image', getUser, requireAuth, (req, res) => {
    const { oldPath, title } = req.body;
    if (!oldPath || !title) return res.status(400).json({ error: '参数缺失' });

    const oldAbsPath = path.join(__dirname, oldPath);
    if (!fs.existsSync(oldAbsPath)) return res.json({ path: oldPath }); // 文件不在了，忽略

    const ext = path.extname(oldAbsPath).toLowerCase();
    const baseName = safeFilename(title);
    let finalName = `${baseName}${ext}`;
    let finalPath = path.join(__dirname, 'images', finalName);
    let counter = 1;
    while (fs.existsSync(finalPath) && finalPath !== oldAbsPath) {
        finalName = `${baseName}_${counter}${ext}`;
        finalPath = path.join(__dirname, 'images', finalName);
        counter++;
    }

    // If target is same as source (already correctly named), no-op
    if (finalPath === oldAbsPath) return res.json({ path: `images/${finalName}` });

    try {
        fs.renameSync(oldAbsPath, finalPath);
        res.json({ path: `images/${finalName}` });
    } catch (err) {
        // rename may fail across drives, try copy+delete
        try {
            fs.copyFileSync(oldAbsPath, finalPath);
            fs.unlinkSync(oldAbsPath);
            res.json({ path: `images/${finalName}` });
        } catch {
            res.status(500).json({ error: '重命名失败' });
        }
    }
});

// ===== SPA fallback =====
app.get('*', getUser, (req, res) => {
    res.sendFile(path.join(__dirname, 'index.html'));
});

app.listen(PORT, '0.0.0.0', () => {
    console.log(`🚀 服务器已启动: http://0.0.0.0:${PORT}`);
});
