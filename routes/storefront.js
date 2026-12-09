const express = require('express');
const router = express.Router();
const {
    supabase,
    readLocalStore,
    writeLocalStore,
    parseProductSpecifications,
    getStoreData
} = require('../services/storeService');

// 1. HOME PAGE
router.get('/', async (req, res) => {
    const data = await getStoreData();
    const bestSellers = data.products.filter(p => p.isBestSeller !== false);
    res.render('index', {
        activePage: 'home',
        collections: data.collections,
        products: bestSellers,
        heroBanners: data.heroBanners,
        announcementBars: data.announcementBars || []
    });
});

// 2. ALL COLLECTIONS PAGE
router.get('/collections', async (req, res) => {
    const data = await getStoreData();
    res.render('collections-page', {
        activePage: 'collections',
        collections: data.collections,
        products: data.products,
        announcementBars: data.announcementBars || []
    });
});

// 3. SINGLE COLLECTION PAGE
router.get('/collection/:id', async (req, res) => {
    const data = await getStoreData();
    const collectionId = req.params.id;
    const currentCollection = data.collections.find(c => String(c.id) === String(collectionId));

    if (!currentCollection) {
        return res.redirect('/collections');
    }

    const filteredProducts = data.products.filter(p => String(p.collectionId) === String(collectionId));
    const backgroundImage = currentCollection.bgImage || currentCollection.image || '';

    res.render('single-collection', {
        activePage: 'collections',
        collections: data.collections,
        collection: currentCollection,
        backgroundImage,
        products: filteredProducts,
        announcementBars: data.announcementBars || []
    });
});

// 4. SINGLE PRODUCT DETAIL PAGE
router.get('/product/:id', async (req, res) => {
    const data = await getStoreData();
    const paramId = String(req.params.id || '').trim();

    const matchedProduct = data.products.find((product, idx) => {
        const fallbackSlug =
            'prod-' + idx + '-' + String(product.name || '').toLowerCase().replace(/[^a-z0-9]+/g, '-');
        return String(product.id) === paramId || fallbackSlug === paramId;
    });

    if (!matchedProduct) {
        return res.redirect('/best-sellers');
    }

    const matchedCollection = data.collections.find(
        (c) => String(c.id) === String(matchedProduct.collectionId)
    );

    const description =
        matchedProduct.description && String(matchedProduct.description).trim()
            ? String(matchedProduct.description).trim()
            : `${matchedProduct.name} is available at Sahulat One with reliable quality and doorstep delivery.`;

    const specifications = parseProductSpecifications(
        matchedProduct.specifications,
        matchedProduct,
        matchedCollection
    );

    const gallery = Array.isArray(matchedProduct.gallery) && matchedProduct.gallery.length > 0
        ? matchedProduct.gallery
        : [matchedProduct.image].filter(Boolean);

    res.render('product-detail', {
        activePage: 'product-detail',
        collections: data.collections,
        products: data.products,
        collection: matchedCollection || null,
        product: {
            ...matchedProduct,
            gallery,
            description
        },
        specifications,
        announcementBars: data.announcementBars || []
    });
});

// 5. BEST SELLERS PAGE
router.get('/best-sellers', async (req, res) => {
    const data = await getStoreData();
    const bestSellers = data.products.filter(p => p.isBestSeller !== false);
    res.render('best-sellers-page', {
        activePage: 'best-sellers',
        collections: data.collections,
        products: bestSellers,
        announcementBars: data.announcementBars || []
    });
});

// 5B. SEARCH RESULTS PAGE
router.get('/search', async (req, res) => {
    const data = await getStoreData();
    const q = String(req.query.q || '').trim();
    const qLower = q.toLowerCase();

    const collectionMap = new Map(
        (data.collections || []).map(c => [String(c.id), String(c.name || '').toLowerCase()])
    );

    const matchedProducts = !qLower
        ? data.products
        : (data.products || []).filter((p) => {
            const name = String(p.name || '').toLowerCase();
            const desc = String(p.description || '').toLowerCase();
            const specs = String(p.specifications || '').toLowerCase();
            const badge = String(p.badge || '').toLowerCase();
            const colName = collectionMap.get(String(p.collectionId)) || '';
            return (
                name.includes(qLower) ||
                colName.includes(qLower) ||
                badge.includes(qLower) ||
                desc.includes(qLower) ||
                specs.includes(qLower)
            );
        });

    res.render('best-sellers-page', {
        activePage: 'search',
        searchQuery: q,
        collections: data.collections,
        products: matchedProducts,
        announcementBars: data.announcementBars || []
    });
});

// 6. DEALS PAGE
router.get('/deals', async (req, res) => {
    const data = await getStoreData();
    const dealProducts = data.products.filter(p => p.isDeal === true);
    res.render('deals-page', {
        activePage: 'deals',
        collections: data.collections,
        products: dealProducts,
        announcementBars: data.announcementBars || []
    });
});

// 7. ABOUT US PAGE
router.get('/about', async (req, res) => {
    const data = await getStoreData();
    res.render('about-page', {
        activePage: 'about',
        collections: data.collections,
        announcementBars: data.announcementBars || []
    });
});

// 8. CONTACT US PAGE
router.get('/contact', async (req, res) => {
    const data = await getStoreData();
    res.render('contact-page', {
        activePage: 'contact',
        collections: data.collections,
        sent: false,
        error: null,
        announcementBars: data.announcementBars || []
    });
});

router.post('/contact', async (req, res) => {
    const data = await getStoreData();
    const name = String(req.body?.name || '').trim();
    const contact = String(req.body?.contact || '').trim();
    const message = String(req.body?.message || '').trim();

    if (!name || !contact || !message) {
        return res.render('contact-page', {
            activePage: 'contact',
            collections: data.collections,
            sent: false,
            error: 'Please fill in your name, phone or email, and message before sending.',
            announcementBars: data.announcementBars || []
        });
    }

    const newMsg = {
        name,
        contact,
        message,
        is_read: false,
        created_at: new Date().toISOString()
    };

    try {
        if (supabase) {
            const { error } = await supabase.from('contact_messages').insert([newMsg]);
            if (error) throw error;
        } else {
            throw new Error('Supabase client not configured');
        }
    } catch (err) {
        console.warn('Contact message fallback to store.json:', err.message);
        const local = readLocalStore();
        local.contactMessages = Array.isArray(local.contactMessages) ? local.contactMessages : [];
        local.contactMessages.unshift({ id: Date.now(), ...newMsg });
        writeLocalStore(local);
    }

    res.render('contact-page', {
        activePage: 'contact',
        collections: data.collections,
        sent: true,
        error: null,
        announcementBars: data.announcementBars || []
    });
});

// 9. WISHLIST PAGE
router.get('/wishlist', async (req, res) => {
    const data = await getStoreData();
    res.render('wishlist', {
        activePage: 'wishlist',
        collections: data.collections,
        products: data.products,
        announcementBars: data.announcementBars || []
    });
});

// 10. CART PAGE
router.get('/cart', async (req, res) => {
    const data = await getStoreData();
    res.render('cart', {
        activePage: 'cart',
        collections: data.collections,
        products: data.products,
        announcementBars: data.announcementBars || []
    });
});

// 11. CUSTOMER ACCOUNT DASHBOARD PAGE
router.get('/account', async (req, res) => {
    const data = await getStoreData();
    res.render('account', {
        activePage: 'account',
        collections: data.collections,
        announcementBars: data.announcementBars || []
    });
});

module.exports = router;