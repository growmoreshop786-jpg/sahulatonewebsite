const express = require('express');
const multer = require('multer');
const router = express.Router();

const upload = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: 10 * 1024 * 1024 }
});

const productUploadFields = upload.fields([
    { name: 'imageFile', maxCount: 1 },
    { name: 'imageFiles', maxCount: 10 }
]);

const collectionUploadFields = upload.fields([
    { name: 'imageFile', maxCount: 1 },
    { name: 'bgImageFile', maxCount: 1 }
]);

const {
    supabase,
    uploadToCloudflareR2,
    parseGalleryList,
    readLocalStore,
    writeLocalStore,
    upsertLocalProductMeta,
    isMissingColumnError,
    mapCollectionRow,
    mapProductRow,
    mapHeroBannerRow,
    normalizeTickerSpeed,
    mapAnnouncementRow,
    requireSupabase,
    getStoreData,
    getAdminContactMessages,
    fetchAdminOrdersList
} = require('../services/storeService');

// NEWSLETTER HELPER (SUPABASE + LOCAL FALLBACK)
function mapSubscriberRow(row) {
    return {
        id: row.id,
        email: String(row.email || '').trim().toLowerCase(),
        createdAt: row.created_at || row.createdAt || new Date().toISOString()
    };
}

async function fetchNewsletterSubscribers() {
    let list = [];

    if (supabase) {
        const { data, error } = await supabase
            .from('newsletter_subscribers')
            .select('*')
            .order('created_at', { ascending: false });

        if (!error && Array.isArray(data)) {
            list = data.map(mapSubscriberRow);
        }
    }

    const local = readLocalStore();
    const localList = Array.isArray(local.newsletterSubscribers)
        ? local.newsletterSubscribers.map(mapSubscriberRow)
        : [];

    const seen = new Set();
    const merged = [];
    for (const item of [...list, ...localList]) {
        if (!item.email || seen.has(item.email)) continue;
        seen.add(item.email);
        merged.push(item);
    }

    return merged;
}

async function handleNewsletterSubscribe(req, res) {
    const rawEmail = String(req.body?.email || '').trim().toLowerCase();
    const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

    if (!rawEmail || !emailRegex.test(rawEmail)) {
        return res.status(400).json({
            ok: false,
            success: false,
            message: 'Please enter a valid email address.'
        });
    }

    const newSub = {
        id: Date.now(),
        email: rawEmail,
        created_at: new Date().toISOString()
    };

    try {
        if (supabase) {
            const { error } = await supabase
                .from('newsletter_subscribers')
                .upsert([{ email: rawEmail, created_at: newSub.created_at }], {
                    onConflict: 'email',
                    ignoreDuplicates: false
                });

            if (error) {
                console.warn('Supabase newsletter insert fallback used:', error.message);
            }
        }

        const local = readLocalStore();
        local.newsletterSubscribers = Array.isArray(local.newsletterSubscribers)
            ? local.newsletterSubscribers
            : [];

        const exists = local.newsletterSubscribers.some(
            (s) => String(s.email || '').toLowerCase() === rawEmail
        );
        if (!exists) {
            local.newsletterSubscribers.unshift(mapSubscriberRow(newSub));
            writeLocalStore(local);
        }

        return res.json({
            ok: true,
            success: true,
            message: 'Subscribed! Your email has been saved.'
        });
    } catch (err) {
        console.error('Newsletter subscribe error:', err.message);
        return res.status(500).json({
            ok: false,
            success: false,
            message: 'Could not save subscription. Please try again.'
        });
    }
}

router.post('/api/newsletter', handleNewsletterSubscribe);

// ADMIN DASHBOARD
router.get('/', async (req, res) => {
    const [data, contactMessages, customerOrders, newsletterSubscribers] = await Promise.all([
        getStoreData(),
        getAdminContactMessages(),
        fetchAdminOrdersList(),
        fetchNewsletterSubscribers()
    ]);

    res.render('admin', {
        collections: data.collections,
        products: data.products,
        heroBanners: data.heroBanners,
        announcementBars: data.announcementBars || [],
        customerOrders,
        contactMessages,
        newsletterSubscribers
    });
});

// REAL-TIME LIVE DATA API
router.get('/api/live-data', async (req, res) => {
    res.set('Cache-Control', 'no-store, no-cache, must-revalidate, private');
    try {
        const [data, customerOrders, contactMessages, newsletterSubscribers] = await Promise.all([
            getStoreData(),
            fetchAdminOrdersList(),
            getAdminContactMessages(),
            fetchNewsletterSubscribers()
        ]);

        res.json({
            ok: true,
            syncedAt: new Date().toISOString(),
            counts: {
                products: data.products.length,
                collections: data.collections.length,
                heroBanners: data.heroBanners.length,
                announcementBars: (data.announcementBars || []).length,
                orders: customerOrders.length,
                messages: contactMessages.length,
                subscribers: newsletterSubscribers.length
            },
            customerOrders,
            contactMessages,
            newsletterSubscribers
        });
    } catch (err) {
        res.status(500).json({ ok: false, error: err.message });
    }
});

// NEWSLETTER SUBSCRIBER DELETE ENDPOINTS
router.post('/api/delete-subscriber/:id', async (req, res) => {
    const id = req.params.id;
    try {
        if (supabase) {
            await supabase.from('newsletter_subscribers').delete().eq('id', id);
        }
        const local = readLocalStore();
        if (Array.isArray(local.newsletterSubscribers)) {
            local.newsletterSubscribers = local.newsletterSubscribers.filter(
                (s) => String(s.id) !== String(id)
            );
            writeLocalStore(local);
        }
        res.json({ ok: true });
    } catch (err) {
        res.status(500).json({ ok: false, error: err.message });
    }
});

router.post('/delete-subscriber/:id', async (req, res) => {
    const id = req.params.id;
    try {
        if (supabase) {
            await supabase.from('newsletter_subscribers').delete().eq('id', id);
        }
        const local = readLocalStore();
        if (Array.isArray(local.newsletterSubscribers)) {
            local.newsletterSubscribers = local.newsletterSubscribers.filter(
                (s) => String(s.id) !== String(id)
            );
            writeLocalStore(local);
        }
    } catch (err) {
        console.warn('Delete subscriber error:', err.message);
    }
    res.redirect('/admin');
});

// LIVE ORDER & MESSAGE API ENDPOINTS
router.post('/api/update-order-status/:id', async (req, res) => {
    if (!requireSupabase(res)) return;
    const status = String(req.body.status || 'Processing').trim();
    const { error } = await supabase
        .from('orders')
        .update({ status })
        .eq('id', req.params.id);

    if (error) return res.status(500).json({ ok: false, error: error.message });
    res.json({ ok: true });
});

router.post('/api/delete-order/:id', async (req, res) => {
    if (!requireSupabase(res)) return;
    const { error } = await supabase
        .from('orders')
        .delete()
        .eq('id', req.params.id);

    if (error) return res.status(500).json({ ok: false, error: error.message });
    res.json({ ok: true });
});

router.post('/api/mark-message-read/:id', async (req, res) => {
    const id = req.params.id;
    try {
        if (supabase) {
            await supabase.from('contact_messages').update({ is_read: true }).eq('id', id);
        }
        const local = readLocalStore();
        if (Array.isArray(local.contactMessages)) {
            local.contactMessages = local.contactMessages.map((m) =>
                String(m.id) === String(id) ? { ...m, is_read: true } : m
            );
            writeLocalStore(local);
        }
        res.json({ ok: true });
    } catch (err) {
        res.status(500).json({ ok: false, error: err.message });
    }
});

router.post('/api/delete-message/:id', async (req, res) => {
    const id = req.params.id;
    try {
        if (supabase) {
            await supabase.from('contact_messages').delete().eq('id', id);
        }
        const local = readLocalStore();
        if (Array.isArray(local.contactMessages)) {
            local.contactMessages = local.contactMessages.filter((m) => String(m.id) !== String(id));
            writeLocalStore(local);
        }
        res.json({ ok: true });
    } catch (err) {
        res.status(500).json({ ok: false, error: err.message });
    }
});

// FORM FALLBACK ENDPOINTS FOR MESSAGES & ORDERS
router.post('/mark-message-read/:id', async (req, res) => {
    const id = req.params.id;
    try {
        if (supabase) {
            await supabase.from('contact_messages').update({ is_read: true }).eq('id', id);
        }
        const local = readLocalStore();
        if (Array.isArray(local.contactMessages)) {
            local.contactMessages = local.contactMessages.map((m) =>
                String(m.id) === String(id) ? { ...m, is_read: true } : m
            );
            writeLocalStore(local);
        }
    } catch (err) {
        console.warn('Mark message read error:', err.message);
    }
    res.redirect('/admin');
});

router.post('/delete-message/:id', async (req, res) => {
    const id = req.params.id;
    try {
        if (supabase) {
            await supabase.from('contact_messages').delete().eq('id', id);
        }
        const local = readLocalStore();
        if (Array.isArray(local.contactMessages)) {
            local.contactMessages = local.contactMessages.filter((m) => String(m.id) !== String(id));
            writeLocalStore(local);
        }
    } catch (err) {
        console.warn('Delete message error:', err.message);
    }
    res.redirect('/admin');
});

router.post('/update-order-status/:id', async (req, res) => {
    if (!requireSupabase(res)) return;

    const status = String(req.body.status || 'Processing').trim();
    const { error } = await supabase
        .from('orders')
        .update({ status })
        .eq('id', req.params.id);

    if (error) return res.status(500).send(`Order status update failed: ${error.message}`);
    res.redirect('/admin');
});

router.post('/delete-order/:id', async (req, res) => {
    if (!requireSupabase(res)) return;

    const { error } = await supabase
        .from('orders')
        .delete()
        .eq('id', req.params.id);

    if (error) return res.status(500).send(`Order delete failed: ${error.message}`);
    res.redirect('/admin');
});

// ONE-TIME SEED ROUTE: IMPORT store.json INTO SUPABASE
router.get('/seed-supabase', async (req, res) => {
    if (!supabase) {
        return res.status(400).send('Supabase client is not configured.');
    }

    try {
        const localData = readLocalStore();

        const colPayload = (localData.collections || []).map((c) => ({
            id: Number(c.id),
            name: c.name,
            icon: c.icon || 'fa-box',
            color: c.color || 'card-blue',
            image: c.image || '',
            bg_image: c.bgImage || c.bg_image || ''
        }));

        const prodPayload = (localData.products || []).map((p) => ({
            id: Number(p.id),
            collection_id: Number(p.collectionId ?? p.collection_id),
            is_best_seller: (p.isBestSeller ?? p.is_best_seller) !== false,
            is_deal: Boolean(p.isDeal ?? p.is_deal),
            name: p.name,
            price: String(p.price ?? ''),
            old_price: String(p.oldPrice ?? p.old_price ?? ''),
            badge: p.badge || '',
            badge_color:
                p.badgeColor ||
                p.badge_color ||
                (p.badge === 'Hot' || p.badge === 'Mega Deal' ? 'badge-red' : 'badge-orange'),
            rating: p.rating || '4.9',
            reviews_count: p.reviewsCount || p.reviews_count || p.reviews || '',
            image: p.image || ''
        }));

        if (colPayload.length > 0) {
            const { error: colErr } = await supabase
                .from('collections')
                .upsert(colPayload, { onConflict: 'id' });
            if (colErr) throw new Error(`Collections seed failed: ${colErr.message}`);
        }

        if (prodPayload.length > 0) {
            const { error: prodErr } = await supabase
                .from('products')
                .upsert(prodPayload, { onConflict: 'id' });
            if (prodErr) throw new Error(`Products seed failed: ${prodErr.message}`);
        }

        res.redirect('/admin');
    } catch (err) {
        console.error('Seed error:', err.message);
        res.status(500).send(`Seed error: ${err.message}`);
    }
});

// --- ANNOUNCEMENT BAR / MARQUEE: ADD, EDIT, DELETE ---

router.post('/add-announcement', async (req, res) => {
    const text = String(req.body.text || '').trim();
    if (!text) return res.redirect('/admin');

    const newBar = {
        id: Date.now(),
        text,
        icon: String(req.body.icon || 'fa-bullhorn').trim(),
        direction: ['left', 'right', 'none'].includes(req.body.direction)
            ? req.body.direction
            : 'left',
        speed: normalizeTickerSpeed(req.body.speed),
        is_active: req.body.isActive !== 'off',
        is_important: req.body.isImportant === 'on'
    };

    const local = readLocalStore();
    local.announcementBars = Array.isArray(local.announcementBars) ? local.announcementBars : [];
    local.announcementBars.push(mapAnnouncementRow(newBar));
    writeLocalStore(local);

    if (supabase) {
        const { error } = await supabase.from('announcement_bars').insert([newBar]);
        if (error) console.warn('Supabase add-announcement fallback used:', error.message);
    }

    res.redirect('/admin');
});

router.post('/edit-announcement/:id', async (req, res) => {
    const text = String(req.body.text || '').trim();
    const updatedFields = {
        ...(text ? { text } : {}),
        icon: String(req.body.icon || 'fa-bullhorn').trim(),
        direction: ['left', 'right', 'none'].includes(req.body.direction)
            ? req.body.direction
            : 'left',
        speed: normalizeTickerSpeed(req.body.speed),
        is_active: req.body.isActive !== 'off',
        is_important: req.body.isImportant === 'on'
    };

    const local = readLocalStore();
    local.announcementBars = Array.isArray(local.announcementBars) ? local.announcementBars : [];
    const idx = local.announcementBars.findIndex(b => String(b.id) === String(req.params.id));
    if (idx !== -1) {
        local.announcementBars[idx] = mapAnnouncementRow({
            ...local.announcementBars[idx],
            ...updatedFields
        });
        writeLocalStore(local);
    }

    if (supabase) {
        const { error } = await supabase
            .from('announcement_bars')
            .update(updatedFields)
            .eq('id', req.params.id);
        if (error) console.warn('Supabase edit-announcement fallback used:', error.message);
    }

    res.redirect('/admin');
});

router.post('/delete-announcement/:id', async (req, res) => {
    const local = readLocalStore();
    local.announcementBars = (local.announcementBars || []).filter(
        b => String(b.id) !== String(req.params.id)
    );
    writeLocalStore(local);

    if (supabase) {
        const { error } = await supabase
            .from('announcement_bars')
            .delete()
            .eq('id', req.params.id);
        if (error) console.warn('Supabase delete-announcement fallback used:', error.message);
    }

    res.redirect('/admin');
});

// --- HERO BANNERS: ADD, EDIT, DELETE ---

router.post('/add-hero-banner', upload.single('imageFile'), async (req, res) => {
    try {
        let imageUrl = (req.body.image || '').trim();
        if (req.file) {
            imageUrl = await uploadToCloudflareR2(req.file, 'hero-banners');
        }

        const bannerId = Date.now();
        const dbRow = {
            id: bannerId,
            badge: (req.body.badge || '').trim(),
            title: (req.body.title || 'Shop Smart • Live Better').trim(),
            description: (req.body.description || '').trim(),
            button_text: (req.body.buttonText || 'Shop Now').trim(),
            button_link: (req.body.buttonLink || '/collections').trim(),
            sale_small: (req.body.saleSmall || 'UP TO').trim(),
            sale_percent: (req.body.salePercent || '').trim(),
            sale_label: (req.body.saleLabel || '').trim(),
            image: imageUrl
        };

        const local = readLocalStore();
        local.heroBanners = local.heroBanners || [];
        local.heroBanners.push(mapHeroBannerRow(dbRow));
        writeLocalStore(local);

        if (supabase) {
            const { error } = await supabase.from('hero_banners').insert([dbRow]);
            if (error) console.error('Supabase add-hero-banner warning:', error.message);
        }

        res.redirect('/admin');
    } catch (err) {
        console.error('Add hero banner error:', err.message);
        res.status(500).send(`Hero banner upload failed: ${err.message}`);
    }
});

router.post('/edit-hero-banner/:id', upload.single('imageFile'), async (req, res) => {
    try {
        const currentStore = await getStoreData();
        const existingBanner = (currentStore.heroBanners || []).find(
            b => String(b.id) === String(req.params.id)
        );
        const existingImageUrl =
            req.body.image !== undefined
                ? String(req.body.image).trim()
                : String(existingBanner?.image || '').trim();

        let imageUrl = existingImageUrl;
        if (req.file) {
            imageUrl = await uploadToCloudflareR2(req.file, 'hero-banners', existingImageUrl);
        }

        const dbUpdate = {
            badge: (req.body.badge || '').trim(),
            title: (req.body.title || existingBanner?.title || 'Shop Smart • Live Better').trim(),
            description: (req.body.description || '').trim(),
            button_text: (req.body.buttonText || 'Shop Now').trim(),
            button_link: (req.body.buttonLink || '/collections').trim(),
            sale_small: (req.body.saleSmall || existingBanner?.saleSmall || 'UP TO').trim(),
            sale_percent: (req.body.salePercent || '').trim(),
            sale_label: (req.body.saleLabel || '').trim(),
            image: imageUrl
        };

        const local = readLocalStore();
        local.heroBanners = local.heroBanners || [];
        const localIdx = local.heroBanners.findIndex(b => String(b.id) === String(req.params.id));
        if (localIdx !== -1) {
            local.heroBanners[localIdx] = mapHeroBannerRow({
                ...local.heroBanners[localIdx],
                ...dbUpdate
            });
            writeLocalStore(local);
        }

        if (supabase) {
            const { error } = await supabase
                .from('hero_banners')
                .update(dbUpdate)
                .eq('id', req.params.id);
            if (error) console.error('Supabase edit-hero-banner warning:', error.message);
        }

        res.redirect('/admin');
    } catch (err) {
        console.error('Edit hero banner error:', err.message);
        res.status(500).send(`Hero banner update failed: ${err.message}`);
    }
});

router.post('/delete-hero-banner/:id', async (req, res) => {
    const local = readLocalStore();
    local.heroBanners = (local.heroBanners || []).filter(
        b => String(b.id) !== String(req.params.id)
    );
    writeLocalStore(local);

    if (supabase) {
        const { error } = await supabase
            .from('hero_banners')
            .delete()
            .eq('id', req.params.id);
        if (error) console.error('Supabase delete-hero-banner warning:', error.message);
    }

    res.redirect('/admin');
});

// --- COLLECTIONS: ADD, EDIT, DELETE ---

router.post('/add-collection', collectionUploadFields, async (req, res) => {
    try {
        let imageUrl = (req.body.image || '').trim();
        let bgImageUrl = (req.body.bgImage || '').trim();

        const mainFile = req.files?.imageFile?.[0];
        const bgFile = req.files?.bgImageFile?.[0];

        if (mainFile) {
            imageUrl = await uploadToCloudflareR2(mainFile, 'collections');
        }
        if (bgFile) {
            bgImageUrl = await uploadToCloudflareR2(bgFile, 'collections-bg');
        }

        const newCol = {
            id: Date.now(),
            name: req.body.name,
            icon: req.body.icon || 'fa-box',
            color: req.body.color || 'card-blue',
            image: imageUrl,
            bg_image: bgImageUrl
        };

        if (supabase) {
            const { error } = await supabase.from('collections').insert([newCol]);
            if (error) {
                console.error('Supabase add-collection error:', error.message);
                return res.status(500).send(`Supabase error: ${error.message}`);
            }
            return res.redirect('/admin');
        }

        const data = readLocalStore();
        data.collections.push(mapCollectionRow(newCol));
        writeLocalStore(data);
        res.redirect('/admin');
    } catch (err) {
        console.error('Add collection upload error:', err.message);
        res.status(500).send(`Upload failed: ${err.message}`);
    }
});

router.post('/edit-collection/:id', collectionUploadFields, async (req, res) => {
    try {
        const currentStore = await getStoreData();
        const existingCol = currentStore.collections.find(c => String(c.id) === String(req.params.id));

        const existingImageUrl =
            req.body.image !== undefined
                ? String(req.body.image).trim()
                : String(existingCol?.image || '').trim();
        const existingBgUrl =
            req.body.bgImage !== undefined
                ? String(req.body.bgImage).trim()
                : String(existingCol?.bgImage || '').trim();

        let imageUrl = existingImageUrl;
        let bgImageUrl = existingBgUrl;

        const mainFile = req.files?.imageFile?.[0];
        const bgFile = req.files?.bgImageFile?.[0];

        if (mainFile) {
            imageUrl = await uploadToCloudflareR2(mainFile, 'collections', existingImageUrl);
        }
        if (bgFile) {
            bgImageUrl = await uploadToCloudflareR2(bgFile, 'collections-bg', existingBgUrl);
        }

        const updatedCol = {
            name: req.body.name,
            icon: req.body.icon || 'fa-box',
            color: req.body.color || 'card-blue',
            image: imageUrl,
            bg_image: bgImageUrl
        };

        if (supabase) {
            const { error } = await supabase
                .from('collections')
                .update(updatedCol)
                .eq('id', req.params.id);
            if (error) {
                console.error('Supabase edit-collection error:', error.message);
                return res.status(500).send(`Supabase error: ${error.message}`);
            }
            return res.redirect('/admin');
        }

        const data = readLocalStore();
        const index = data.collections.findIndex(c => String(c.id) === String(req.params.id));
        if (index !== -1) {
            data.collections[index] = mapCollectionRow({
                ...data.collections[index],
                ...updatedCol
            });
            writeLocalStore(data);
        }
        res.redirect('/admin');
    } catch (err) {
        console.error('Edit collection upload error:', err.message);
        res.status(500).send(`Upload failed: ${err.message}`);
    }
});

router.post('/delete-collection/:id', async (req, res) => {
    if (supabase) {
        const { error } = await supabase
            .from('collections')
            .delete()
            .eq('id', req.params.id);
        if (!error) return res.redirect('/admin');
    }

    const data = readLocalStore();
    data.collections = data.collections.filter(c => String(c.id) !== String(req.params.id));
    writeLocalStore(data);
    res.redirect('/admin');
});

// --- PRODUCTS: ADD, EDIT, DELETE ---

router.post('/add-product', productUploadFields, async (req, res) => {
    try {
        const singleFile = req.files?.imageFile?.[0] || null;
        const multiFiles = Array.isArray(req.files?.imageFiles) ? req.files.imageFiles : [];

        const uploadedUrls = [];
        if (singleFile) {
            const u = await uploadToCloudflareR2(singleFile, 'products');
            if (u) uploadedUrls.push(u);
        }
        for (const f of multiFiles) {
            const u = await uploadToCloudflareR2(f, 'products');
            if (u) uploadedUrls.push(u);
        }

        const extraUrls = parseGalleryList(req.body.galleryImages);
        const directUrl = (req.body.image || '').trim();
        const allImages = Array.from(
            new Set([directUrl, ...uploadedUrls, ...extraUrls].filter(Boolean))
        );
        const imageUrl = allImages[0] || '';

        const isBestSeller = req.body.isBestSeller === 'on';
        const isDeal = req.body.isDeal === 'on';
        const badge = req.body.badge || '';
        const badgeColor =
            badge === 'Hot' || badge === 'Mega Deal' ? 'badge-red' : 'badge-orange';
        const productId = Date.now();
        const rating = String(req.body.rating || '4.9').trim() || '4.9';
        const reviewsCount = String(req.body.reviewsCount ?? req.body.reviews ?? '').trim();
        const aboutItems = String(req.body.aboutItems || '').trim();
        const description = String(req.body.description || '').trim();
        const specifications = String(req.body.specifications || '').trim();

        const baseRow = {
            id: productId,
            collection_id: Number(req.body.collectionId),
            is_best_seller: isBestSeller,
            is_deal: isDeal,
            name: req.body.name,
            price: req.body.price,
            old_price: req.body.oldPrice || '',
            badge,
            badge_color: badgeColor,
            rating,
            image: imageUrl
        };

        upsertLocalProductMeta(productId, {
            name: req.body.name,
            image: imageUrl,
            gallery: allImages,
            rating,
            reviewsCount,
            aboutItems,
            description,
            specifications
        });

        if (supabase) {
            const fullRow = {
                ...baseRow,
                reviews_count: reviewsCount,
                about_items: aboutItems,
                gallery: allImages,
                description,
                specifications
            };

            let { error } = await supabase.from('products').insert([fullRow]);

            if (error && isMissingColumnError(error.message)) {
                const retry = await supabase.from('products').insert([baseRow]);
                error = retry.error;
            }

            if (error) {
                console.error('Supabase add-product error:', error.message);
                return res.status(500).send(`Supabase error: ${error.message}`);
            }
            return res.redirect('/admin');
        }

        const data = readLocalStore();
        const idx = data.products.findIndex((p) => String(p.id) === String(productId));
        const mapped = mapProductRow({
            ...baseRow,
            reviews_count: reviewsCount,
            about_items: aboutItems,
            gallery: allImages,
            description,
            specifications
        });
        if (idx !== -1) {
            data.products[idx] = { ...data.products[idx], ...mapped };
        } else {
            data.products.push(mapped);
        }
        writeLocalStore(data);
        res.redirect('/admin');
    } catch (err) {
        console.error('Add product upload error:', err.message);
        res.status(500).send(`Upload failed: ${err.message}`);
    }
});

router.post('/edit-product/:id', productUploadFields, async (req, res) => {
    try {
        const currentStore = await getStoreData();
        const existingProd = currentStore.products.find(p => String(p.id) === String(req.params.id));

        const singleFile = req.files?.imageFile?.[0] || null;
        const multiFiles = Array.isArray(req.files?.imageFiles) ? req.files.imageFiles : [];

        const newGalleryUploads = [];
        if (singleFile) {
            const u = await uploadToCloudflareR2(singleFile, 'products');
            if (u) newGalleryUploads.push(u);
        }
        for (const f of multiFiles) {
            const u = await uploadToCloudflareR2(f, 'products');
            if (u) newGalleryUploads.push(u);
        }

        const existingGallery = Array.isArray(existingProd?.gallery)
            ? existingProd.gallery
            : (existingProd?.image ? [existingProd.image] : []);

        const keptUrls =
            req.body.galleryImages !== undefined
                ? parseGalleryList(req.body.galleryImages)
                : existingGallery;

        const combinedGallery = Array.from(
            new Set([...keptUrls, ...newGalleryUploads].filter(Boolean))
        );

        const mainImageUrl = combinedGallery[0] || '';

        const isBestSeller = req.body.isBestSeller === 'on';
        const isDeal = req.body.isDeal === 'on';
        const badge = req.body.badge || '';
        const badgeColor =
            badge === 'Hot' || badge === 'Mega Deal' ? 'badge-red' : 'badge-orange';
        const rating =
            req.body.rating !== undefined && String(req.body.rating).trim() !== ''
                ? String(req.body.rating).trim()
                : (existingProd?.rating || '4.9');
        const reviewsCount =
            req.body.reviewsCount !== undefined
                ? String(req.body.reviewsCount).trim()
                : (req.body.reviews !== undefined
                    ? String(req.body.reviews).trim()
                    : (existingProd?.reviewsCount || existingProd?.reviews || ''));
        const aboutItems =
            req.body.aboutItems !== undefined
                ? String(req.body.aboutItems).trim()
                : (existingProd?.aboutItems || existingProd?.highlights || '');
        const description =
            req.body.description !== undefined
                ? String(req.body.description).trim()
                : (existingProd?.description || '');
        const specifications =
            req.body.specifications !== undefined
                ? String(req.body.specifications).trim()
                : (existingProd?.specifications || '');

        const baseUpdate = {
            collection_id: Number(req.body.collectionId),
            is_best_seller: isBestSeller,
            is_deal: isDeal,
            name: req.body.name,
            price: req.body.price,
            old_price: req.body.oldPrice || '',
            badge,
            badge_color: badgeColor,
            rating,
            image: mainImageUrl
        };

        upsertLocalProductMeta(req.params.id, {
            name: req.body.name,
            image: mainImageUrl,
            gallery: combinedGallery,
            rating,
            reviewsCount,
            aboutItems,
            description,
            specifications
        });

        if (supabase) {
            const fullUpdate = {
                ...baseUpdate,
                reviews_count: reviewsCount,
                about_items: aboutItems,
                gallery: combinedGallery,
                description,
                specifications
            };

            let { error } = await supabase
                .from('products')
                .update(fullUpdate)
                .eq('id', req.params.id);

            if (error && isMissingColumnError(error.message)) {
                const retry = await supabase
                    .from('products')
                    .update(baseUpdate)
                    .eq('id', req.params.id);
                error = retry.error;
            }

            if (error) {
                console.error('Supabase update product error:', error.message);
                return res.status(500).send(`Supabase error: ${error.message}`);
            }
            return res.redirect('/admin');
        }

        const data = readLocalStore();
        const index = data.products.findIndex(p => String(p.id) === String(req.params.id));
        if (index !== -1) {
            data.products[index] = {
                ...data.products[index],
                ...mapProductRow({
                    ...baseUpdate,
                    id: data.products[index].id,
                    reviews_count: reviewsCount,
                    about_items: aboutItems,
                    gallery: combinedGallery,
                    description,
                    specifications
                })
            };
            writeLocalStore(data);
        }
        res.redirect('/admin');
    } catch (err) {
        console.error('Edit product upload error:', err.message);
        res.status(500).send(`Upload failed: ${err.message}`);
    }
});

router.post('/delete-product/:id', async (req, res) => {
    if (supabase) {
        const { error } = await supabase
            .from('products')
            .delete()
            .eq('id', req.params.id);
        if (!error) return res.redirect('/admin');
    }

    const data = readLocalStore();
    data.products = data.products.filter(p => String(p.id) !== String(req.params.id));
    writeLocalStore(data);
    res.redirect('/admin');
});

module.exports = router;