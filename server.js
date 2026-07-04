const express = require('express');
const mongoose = require('mongoose');
const session = require('express-session');
const bodyParser = require('body-parser');
const path = require('path');

// Strictly enforce MONGODB_URI
if (!process.env.MONGODB_URI) {
    console.error("FATAL ERROR: MONGODB_URI is missing.");
    console.error("Please set it in your Render.com Environment Variables.");
    process.exit(1);
}

const app = express();
const PORT = process.env.PORT || 3000;

app.use(bodyParser.urlencoded({ extended: true }));
app.use(bodyParser.json());
app.set('view engine', 'ejs');
app.set('views', path.join(__dirname, 'views'));

app.use(session({
    secret: 'secret_key_cms',
    resave: false,
    saveUninitialized: true
}));

// Mongoose Models
const Course = mongoose.model('Course', new mongoose.Schema({ name: String }));
const Subject = mongoose.model('Subject', new mongoose.Schema({ name: String, course_id: { type: mongoose.Schema.Types.ObjectId, ref: 'Course' } }));
const User = mongoose.model('User', new mongoose.Schema({
    full_name: String, email: String, password: { type: String, default: '123456' },
    role: { type: String, enum: ['admin', 'staff', 'student'] },
    gender: String, address: String, profile_pic: { type: String, default: 'default.png' },
    course_id: { type: mongoose.Schema.Types.ObjectId, ref: 'Course' }, session_id: String
}));
const Attendance = mongoose.model('Attendance', new mongoose.Schema({
    student_id: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    subject_id: { type: mongoose.Schema.Types.ObjectId, ref: 'Subject' },
    course_id: { type: mongoose.Schema.Types.ObjectId, ref: 'Course' },
    status: String, date: String
}));
const Score = mongoose.model('Score', new mongoose.Schema({
    student_id: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    subject_id: { type: mongoose.Schema.Types.ObjectId, ref: 'Subject' },
    score: Number
}));
const Leave = mongoose.model('Leave', new mongoose.Schema({
    user_id: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    role: String, date: String, message: String,
    status: { type: String, default: 'Pending' },
    created_at: { type: Date, default: Date.now }
}));
const Notification = mongoose.model('Notification', new mongoose.Schema({
    message: String, type: String, created_at: { type: Date, default: Date.now }
}));
const Feedback = mongoose.model('Feedback', new mongoose.Schema({
    student_id: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    message: String, created_at: { type: Date, default: Date.now }
}));

mongoose.connect(process.env.MONGODB_URI, { useNewUrlParser: true, useUnifiedTopology: true })
    .then(() => {
        console.log("Connected to MongoDB.");
        initAdmin();
    }).catch(err => console.error("MongoDB Connection Error:", err));

async function initAdmin() {
    const adminExists = await User.findOne({ role: 'admin' });
    if (!adminExists) {
        await User.create({ email: 'admin@gmail.com', password: '123456', role: 'admin', full_name: 'Administrator' });
        console.log("Default admin created (admin@gmail.com / 123456)");
    }
}

const requireAuth = (req, res, next) => {
    if (!req.session.user) return res.redirect('/login');
    next();
};

app.get('/', (req, res) => res.redirect('/app'));

app.get('/login', (req, res) => {
    res.render('login', { error: req.query.error });
});

app.post('/login', async (req, res) => {
    try {
        const user = await User.findOne({ email: req.body.email, password: req.body.password });
        if (user) {
            req.session.user = user;
            res.redirect('/app?page=dashboard');
        } else {
            res.redirect('/login?error=Invalid credentials');
        }
    } catch (err) {
        res.redirect('/login?error=Database Error');
    }
});

app.get('/logout', (req, res) => {
    req.session.destroy();
    res.redirect('/login');
});

const appHandler = async (req, res) => {
    try {
        let success_msg = req.query.msg || null;
        let page = req.query.page || 'dashboard';
        const user = req.session.user;

        // 2. Handle deletion via GET
        if (req.query.delete && req.query.table && req.query.id) {
            const { table, id } = req.query;
            if (table === 'courses') await Course.findByIdAndDelete(id);
            else if (table === 'subjects') await Subject.findByIdAndDelete(id);
            else if (table === 'staff' || table === 'students') await User.findByIdAndDelete(id);
            return res.redirect(`/app?page=${page}&msg=Record deleted successfully.`);
        }

        // 3. POST Actions
        if (req.method === 'POST') {
            const action = req.body.action;
            let msg = "Action completed successfully.";
            
            switch (action) {
                case 'add_course': await Course.create({ name: req.body.name }); break;
                case 'add_subject': await Subject.create({ name: req.body.name, course_id: req.body.course_id }); break;
                case 'add_staff': await User.create({ ...req.body, role: 'staff' }); break;
                case 'add_student': await User.create({ ...req.body, role: 'student' }); break;
                case 'save_attendance':
                    const { date, course_id, subject_id, attendance } = req.body;
                    await Attendance.deleteMany({ date, subject_id, course_id });
                    if (attendance) {
                        for (let student_id in attendance) {
                            await Attendance.create({ student_id, subject_id, course_id, date, status: attendance[student_id] });
                        }
                    }
                    msg = "Attendance saved successfully.";
                    break;
                case 'save_scores':
                    const { subject_id: s_id, score } = req.body;
                    if (score) {
                        for (let student_id in score) {
                            if (score[student_id] !== '') {
                                await Score.findOneAndUpdate(
                                    { student_id, subject_id: s_id },
                                    { score: Number(score[student_id]) },
                                    { upsert: true, new: true }
                                );
                            }
                        }
                    }
                    msg = "Scores saved successfully.";
                    break;
                case 'apply_leave':
                    await Leave.create({ user_id: user._id, role: user.role, date: req.body.date, message: req.body.message });
                    break;
                case 'update_leave':
                    await Leave.findByIdAndUpdate(req.body.leave_id, { status: req.body.status });
                    break;
                case 'send_notification':
                    await Notification.create({ message: req.body.message, type: req.body.type });
                    break;
                case 'send_feedback':
                    await Feedback.create({ student_id: user._id, message: req.body.message });
                    break;
            }
            return res.redirect(`/app?page=${page}&msg=${encodeURIComponent(msg)}`);
        }

        // 4. GET Rendering Base Data
        let data = {
            user, page, success_msg,
            fetched_students: [], exam_students: [],
            existing_scores: {}, existing_attendance: {}
        };

        // 5. Always fetch
        data.courses = await Course.find();
        data.subjects = await Subject.find().populate('course_id');

        // 6. Page-specific fetching
        if (page === 'dashboard') {
            data.total_students = await User.countDocuments({ role: 'student' });
            data.total_staff = await User.countDocuments({ role: 'staff' });
            data.total_courses = await Course.countDocuments();
            data.total_subjects = await Subject.countDocuments();
            data.att_count = await Attendance.countDocuments();
            if (user.role === 'student') {
                data.total_present = await Attendance.countDocuments({ student_id: user._id, status: 'Present' });
                data.total_total = await Attendance.countDocuments({ student_id: user._id });
            }
        }
        else if (page === 'manage_staff') {
            data.staffs = await User.find({ role: 'staff' });
        }
        else if (page === 'manage_students') {
            data.students = await User.find({ role: 'student' }).populate('course_id');
        }
        else if (page === 'manage_attendance' || page === 'take_attendance') {
            const { fetch_course, fetch_date, fetch_subject } = req.query;
            if (fetch_course && fetch_date && fetch_subject) {
                data.fetched_students = await User.find({ role: 'student', course_id: fetch_course });
                const existing = await Attendance.find({ date: fetch_date, subject_id: fetch_subject, course_id: fetch_course });
                existing.forEach(a => data.existing_attendance[a.student_id] = a.status);
                data.fetch_date = fetch_date; data.fetch_course = fetch_course; data.fetch_subject = fetch_subject;
            }
        }
        else if (page === 'manage_exams') {
            const { fetch_course, fetch_subject } = req.query;
            if (fetch_course && fetch_subject) {
                data.exam_students = await User.find({ role: 'student', course_id: fetch_course });
                const scores = await Score.find({ subject_id: fetch_subject });
                scores.forEach(s => data.existing_scores[s.student_id] = s.score);
                data.fetch_course = fetch_course; data.fetch_subject = fetch_subject;
            }
        }
        else if (page === 'notifications') {
            data.leaves = await Leave.find().populate('user_id').sort('-created_at');
        }
        else if (page === 'staff_notifs' || page === 'student_notifs') {
            const targetRole = user.role === 'staff' ? 'staff' : 'student';
            data.notifs = await Notification.find({ type: targetRole }).sort('-created_at');
        }
        else if (page === 'apply_leave') {
            data.my_leaves = await Leave.find({ user_id: user._id }).sort('-created_at');
        }
        else if (page === 'view_attendance') {
            data.logs = await Attendance.find().populate('student_id subject_id').sort('-date').limit(50);
        }
        else if (page === 'my_attendance') {
            data.my_att = await Attendance.find({ student_id: user._id }).populate('subject_id').sort('-date');
        }
        else if (page === 'exam_results') {
            data.scores = await Score.find({ student_id: user._id }).populate('subject_id');
        }

        res.render('app', data);
    } catch (err) {
        console.error(err);
        res.status(500).send("An error occurred while loading the page.");
    }
};

app.get('/app', requireAuth, appHandler);
app.post('/app', requireAuth, appHandler);

app.all('*', (req, res) => res.status(404).send(`Route Not Found: ${req.method} ${req.url}`));

app.listen(PORT, '0.0.0.0', () => console.log(`Server running on port ${PORT}`));
