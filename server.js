require('dotenv').config();
const express = require('express');
const path = require('path');

const storefrontRoutes = require('./routes/storefront');
const customerApiRoutes = require('./routes/customerApi');
const adminRoutes = require('./routes/admin');

const app = express();
const PORT = process.env.PORT || 3000;

app.set('view engine', 'ejs');
app.set('views', path.join(__dirname, 'views'));

app.use(express.static(path.join(__dirname, 'public')));
app.use(express.urlencoded({ extended: true }));
app.use(express.json());

app.use('/', storefrontRoutes);
app.use('/api', customerApiRoutes);
app.use('/admin', adminRoutes);

if (!process.env.VERCEL) {
    app.listen(PORT, () => {
        console.log(`Sahulat One running on: http://localhost:${PORT}`);
        console.log(`Admin Panel: http://localhost:${PORT}/admin`);
    });
}

module.exports = app;