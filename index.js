const express = require('express');
const cors = require('cors');
const axios = require('axios');
const dotenv = require('dotenv');
const path = require('path');
const fs = require('fs');
const { fileURLToPath } = require('url');
const { dirname } = require('path');
const pool = require('./db.js');
const NodeCache = require('node-cache');
const { data } = require('react-router-dom');  // (Note: This seems unnecessary unless you use 'data' elsewhere)
const admin = require('./Firebaseadmin.js');
const verifyFirebaseToken =require('./authMiddleware.js');
const { error } = require('console');
// const __filename = fileURLToPath(import.meta.url);
// const __dirname = dirname(__filename);


dotenv.config();

const app = express();
const PORT = process.env.PORT || 5000;

app.use(cors({
  origin: 'http://localhost:5173', // Your frontend URL
  methods: ['GET', 'POST', 'PUT', 'DELETE', 'OPTIONS'],
  allowedHeaders: ['Content-Type', 'Authorization']
}));
app.use(express.json());

// 📖 Get Quran Surah
// server.js - Updated Quran API Endpoint
const quranDataPath = path.join(__dirname, './audio.json');
let quranData = {};

try {
  const rawData = fs.readFileSync(quranDataPath);
  quranData = JSON.parse(rawData);
  console.log('Quran data loaded successfully');
  console.log(quranData)
 
} catch (err) {
  console.error('Error loading Quran data:', err);
  process.exit(1);
}

//translations

const translations = {
  'en.sahih': 'Sahih International',
  'en.pickthall': 'Pickthall',
  'en.yusufali': 'Yusuf Ali',
  'ur.maududi': 'Urdu (Maududi)',
  'fr.hamidullah': 'French (Hamidullah)',
  'es.bornez': 'Spanish (Bornez)',
  'de.aburida': 'German (Abu Rida)',
  'id.muntakhab': 'Indonesian (Muntakhab)'
};

// Get list of available translations
app.get('/api/quran/translations', (req, res) => {
  res.json({ success: true, data: translations });
});


// Express route to sync Firebase users with MySQL
app.post('/api/users/sync', async (req, res) => {
  const { firebaseToken } = req.body;

  try {
    // Verify Firebase token
    const decodedToken = await admin.auth().verifyIdToken(firebaseToken);
    const { uid, email, name } = decodedToken;
    console.log(decodedToken)
    // Check if user exists in MySQL
    const [existingUser] = await pool.query(
      'SELECT * FROM users WHERE firebase_uid = ?', 
      [uid]
    );

    if (existingUser.length === 0) {
      // Create new user in MySQL
      await pool.query(
        'INSERT INTO users (firebase_uid, email, name) VALUES (?, ?, ?)',
        [uid, email, name || '']
      );
    }

    res.json({ success: true });
  } catch (error) {
    console.error('Error syncing user:', error);
    res.status(500).json({ success: false, error: error.message });
  }
});


// Get specific translation for a verse
app.get('/api/quran/:surahNumber/:ayahNumber/translation/:language', async (req, res) => {
  try {
    const { surahNumber, ayahNumber, language } = req.params;
    
    if (!translations[language]) {
      return res.status(400).json({ success: false, error: 'Invalid translation language' });
    }

    const response = await axios.get(
      `https://api.alquran.cloud/v1/ayah/${surahNumber}:${ayahNumber}/${language}`
    );

    if (response.data.code === 200 && response.data.data) {
      res.json({
        success: true,
        data: {
          text: response.data.data.text,
          language: language,
          name: translations[language]
        }
      });
    } else {
      res.status(404).json({ success: false, error: 'Translation not found' });
    }
  } catch (error) {
    console.error('Translation error:', error);
    res.status(500).json({ success: false, error: 'Failed to fetch translation' });
  }
});

// Get all Surahs
app.get('/api/quran/surahs', (req, res) => {
  try {
    const surahs = quranData.data.surahs.map(surah => ({
      number: surah.number,
      name: surah.name,
      englishName: surah.englishName,
      englishNameTranslation: surah.englishNameTranslation,
      ayahsCount: surah.ayahs.length
    }));
    res.json({ success: true, data: surahs });
    console.log(surahs)
  } catch (error) {
    res.status(500).json({ success: false, error: 'Failed to fetch Surahs' });
  }
});

// Get specific Surah with verses
app.get('/api/quran/:surahNumber', (req, res) => {
  try {
    const surahNumber = parseInt(req.params.surahNumber);
    const surah = quranData.data.surahs.find(s => s.number === surahNumber);
    
    if (!surah) {
      return res.status(404).json({ success: false, error: 'Surah not found' });
    }

    res.json({ success: true, data: surah });
  } catch (error) {
    res.status(500).json({ success: false, error: 'Failed to fetch Surah' });
  }
});

// Get specific Ayah
app.get('/api/quran/:surahNumber/:ayahNumber', (req, res) => {
  try {
    const surahNumber = parseInt(req.params.surahNumber);
    const ayahNumber = parseInt(req.params.ayahNumber);
    
    const surah = quranData.data.surahs.find(s => s.number === surahNumber);
    if (!surah) {
      return res.status(404).json({ success: false, error: 'Surah not found' });
    }

    const ayah = surah.ayahs.find(a => a.numberInSurah === ayahNumber);
    if (!ayah) {
      return res.status(404).json({ success: false, error: 'Ayah not found' });
    }

    res.json({ 
      success: true, 
      data: {
        ...ayah,
        surahInfo: {
          number: surah.number,
          name: surah.name,
          englishName: surah.englishName
        }
      }
    });
  } catch (error) {
    res.status(500).json({ success: false, error: 'Failed to fetch Ayah' });
  }
});


app.get('/api/categories', async (req, res) => {
  try {
    const response = await axios.get('https://hadeethenc.com/api/v1/categories/list/?language=en');
    res.json(response.data);
  } catch (error) {
    console.error('Error fetching categories:', error);
    res.status(500).json({ error: 'Failed to fetch categories' });
  }
});



// Hadiths by category endpoint with full details
app.get('/api/hadiths/:categoryId', async (req, res) => {
  const { categoryId } = req.params;
  try {
    // First get the list of hadiths
    const listResponse = await axios.get(
      `https://hadeethenc.com/api/v1/hadeeths/list/?language=en&category_id=${categoryId}&page=1&per_page=20`
    );
    
    // Then get details for each hadith
    const hadithsWithDetails = await Promise.all(
      listResponse.data.data.map(async (hadith) => {
        try {
          const detailResponse = await axios.get(
            `https://hadeethenc.com/api/v1/hadeeths/one/?language=en&id=${hadith.id}`
          );
          
          // Extract and format reference information
          const details = detailResponse.data;
          // console.log("")
          let reference = '';
          
        
            // Handle different source formats
            if (details.attribution) {
              reference = details.attribution;
              if (details.grade) {
                reference += ` ${details.grade}`;
              }
            } else if (details.source.english) {
              reference = details.source.english;
              if (details.source.hadeeth_number) {
                reference += ` ${details.source.hadeeth_number}`;
              }
            }
          
          
          // Fallback if no proper reference found
          if (!reference && hadith.reference) {
            reference = hadith.reference;
          }
          
          return {
            ...hadith,
            details: {
              ...details,
              formattedReference: reference.trim() || 'Reference not available'
            }
          };
        } catch (error) {
          console.error(`Error fetching details for hadith ${hadith.id}:`, error);
          return {
            ...hadith,
            details: {
              formattedReference: hadith.reference || 'Reference not available'
            }
          };
        }
      })
    );

    
    
    res.json(hadithsWithDetails);
  } catch (error) {
    console.error('Error fetching hadiths:', error);
    res.status(500).json({ error: 'Failed to fetch hadiths' });
  }
});
//Yeh plans get krne ki request

app.get('/api/plans', async (req, res) => {
  try {
    const [plans] = await pool.query('SELECT * FROM learning_plans');
    res.json(plans.map(plan => ({
      ...plan,
      price: Number(plan.price),
      features: (() => {
        try {
          return JSON.parse(plan.features);
        } catch (e) {
          console.warn('Invalid JSON in plan.features:', plan.features);
          return plan.features; // fallback
        }
      })()
    })));
    console.log(plans);
  } catch (error) {
    console.error('Error fetching plans:', error);
    res.status(500).json({ error: 'Failed to fetch plans' });
  }
});

//For new plan

// Add this to your existing server.js
app.post('/api/plans/add', async (req, res) => {
  try {
    const {
      title,
      teacher,
      description,
      duration,
      students,
      price,
      category,
      level,
      features,
      rating,
      image,
      teacher_image
    } = req.body;

    const [result] = await pool.query(
      `INSERT INTO learning_plans 
      (title, teacher, description, duration, students, price, category, level, features, rating, image, teacher_image)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        title,
        teacher,
        description,
        duration,
        students,
        price,
        category,
        level,
        JSON.stringify(features),
        rating,
        image,
        teacher_image
      ]
    );

    res.status(201).json({
      success: true,
      message: 'Plan added successfully',
      planId: result.insertId
    });
  } catch (error) {
    console.error('Error adding plan:', error);
    res.status(500).json({
      success: false,
      message: 'Failed to add plan'
    });
  }
});

//for books

app.get('/api/books', async (req, res) => {
  try {
    const [books] = await pool.query('SELECT * FROM books', [req.params.id]);
    if (books.length === 0) {
      return res.status(404).json({ error: 'Book not found' });
    }
    res.json(books);
  } catch (error) {
    console.error('Error fetching book:', error);
    res.status(500).json({ error: 'Failed to fetch book' });
  }
});

// POST create new book
app.post('/api/books', async (req, res) => {
  try {
    const { title, author, description, price, category, rating, image_url } = req.body;
    
    const [result] = await pool.query(
      `INSERT INTO books 
      (title, author, description, price, category, rating, image_url)
      VALUES (?, ?, ?, ?, ?, ?, ?)`,
      [title, author, description, price, category, rating || null, image_url]
    );

    const [newBook] = await pool.query('SELECT * FROM books WHERE id = ?', [result.insertId]);
    res.status(201).json(newBook[0]);
  } catch (error) {
    console.error('Error creating book:', error);
    res.status(500).json({ error: 'Failed to create book' });
  }
});

//For BLog Posts

app.get('/posts', async (req, res) => {
  try {
    // Get all posts
    const [posts] = await pool.query(`
      SELECT bp.*, 
             COUNT(c.comment_id) as comments_count
      FROM blog_posts bp
      LEFT JOIN comments c ON bp.post_id = c.post_id
      GROUP BY bp.post_id
      ORDER BY bp.created_at DESC
    `);

    // For each post, get the comments
    for (let post of posts) {
      const [comments] = await pool.query(`
        SELECT * FROM comments 
        WHERE post_id = ?
        ORDER BY created_at
      `, [post.post_id]);
      post.comments = comments;
    }
   console.log("success")
    res.json(posts);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to fetch posts' });
  }
});

// Create a new blog post
app.post('/posts', async (req, res) => {
  const { author_name, author_image, title, content } = req.body;
  
  try {
    const [result] = await pool.query(`
      INSERT INTO blog_posts (author_name, author_image, title, content)
      VALUES (?, ?, ?, ?)
    `, [author_name, author_image || null, title, content]);

    const [newPost] = await pool.query(`
      SELECT * FROM blog_posts WHERE post_id = ?
    `, [result.insertId]);

    res.status(201).json(newPost[0]);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to create post' });
  }
});

// Add a like to a post
app.put('/posts/:id/like', async (req, res) => {
  const { id } = req.params;
  const { increment } = req.body;

  try {
    await pool.query(`
      UPDATE blog_posts 
      SET likes = likes + ?
      WHERE post_id = ?
    `, [increment, id]);

    res.json({ success: true });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to update likes' });
  }
});

// Add a comment to a post
app.post('/posts/:id/comments', async (req, res) => {
  const { id } = req.params;
  const { commenter_name, content } = req.body;

  try {
    const [result] = await pool.query(`
      INSERT INTO comments (post_id, commenter_name, content)
      VALUES (?, ?, ?)
    `, [id, commenter_name, content]);

    const [newComment] = await pool.query(`
      SELECT * FROM comments WHERE comment_id = ?
    `, [result.insertId]);

    res.status(201).json(newComment[0]);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to add comment' });
  }
});

//for the tafseer
const tafsirCache = new NodeCache({ stdTTL: 60 * 60 });

// Get Tafsir for a verse
app.get('/tafsir/:tafsir/:surah/:ayah', async (req, res) => {
  const { tafsir, surah, ayah } = req.params;
  const cacheKey = `${tafsir}-${surah}-${ayah}`;

  console.log(`Fetching tafsir for ${tafsir}/${surah}/${ayah}`); // Debug log

  try {
    const response = await axios.get(
      `https://cdn.jsdelivr.net/gh/spa5k/tafsir_api@main/tafsir/${tafsir}/${surah}/${ayah}.json`,
      {
        validateStatus: (status) => status < 500
      }
    );

    console.log('API Response:', response.data); // Debug log

    // Check if response contains actual data
    if (!response.data) {
      throw new Error('Empty response from tafsir API');
    }

    // Adjust according to actual API response structure
    const tafsirText = response.data.text || response.data.content || 'Tafsir not available';

    const result = {
      success: true,
      data: {
        text: tafsirText,
        source: 'Jalalayn',
        surah: parseInt(surah),
        ayah: parseInt(ayah)
      }
    };

    console.log('Processed Result:', result); // Debug log
    res.json(result);

  } catch (error) {
    console.error('Error fetching Tafsir:', error);
    res.status(200).json({
      success: false,
      message: 'Tafsir not available for this verse',
      data: {
        text: 'Tafsir not available for this verse',
        source: 'Jalalayn',
        surah: parseInt(surah),
        ayah: parseInt(ayah)
      }
    });
  }
});

//for fetching user saved verses

// In your backend route for saving content

app.post("/api/user/save-content", verifyFirebaseToken, async (req, res) => {
  const { uid } = req.user;
  const { content_type, content_id, content_data, tags } = req.body;

  try {
    // Check if content is already saved
    const [existing] = await pool.query(
      `SELECT id FROM saved_content WHERE user_id = ? AND content_type = ? AND content_id = ?`,
      [uid, content_type, content_id]
    );

    if (existing.length > 0) {
      return res.status(200).json({ 
        success: false, 
        message: "This content is already in your saved items.",
        code: "CONTENT_ALREADY_SAVED"
      });
    }

    // Save new content
    await pool.query(
      `INSERT INTO saved_content (user_id, content_type, content_id, content_data, tags)
       VALUES (?, ?, ?, ?, ?)`,
      [uid, content_type, content_id, JSON.stringify(content_data), tags?.join(",")]
    );

    res.json({ 
      success: true, 
      message: "Content saved successfully." 
    });
    
  } catch (error) {
    console.error("Error saving content:", error);
    res.status(500).json({ 
      success: false, 
      error: "Failed to save content.",
      details: error.message 
    });
  }
});


// Get all saved content for a user //for quran
app.get("/api/user/saved-content", verifyFirebaseToken, async (req, res) => {
  const { uid } = req.user;

  try {
    // Check if created_at column exists
    const [columns] = await pool.query(
      `SHOW COLUMNS FROM saved_content LIKE 'created_at'`
    );

    const orderBy = columns.length > 0 ? 'created_at DESC' : 'id DESC';

    const [results] = await pool.query(
      `SELECT id, content_type, content_id, content_data, tags 
       FROM saved_content 
       WHERE user_id = ? 
       ORDER BY ${orderBy}`,
      [uid]
    );

    // Don't parse content_data here - let frontend handle it
    const formattedResults = results.map(item => ({
      ...item,
      tags: item.tags || '' // Ensure tags is at least an empty string
    }));

    res.json(formattedResults);
  } catch (error) {
    console.error("Database error:", {
      message: error.message,
      stack: error.stack,
      sql: error.sql,
      code: error.code
    });
    
    res.status(500).json({ 
      success: false,
      error: "Failed to fetch saved content",
      details: process.env.NODE_ENV === 'development' ? error.message : undefined
    });
  }
});
// Delete saved content
app.delete("/api/user/saved-content/:id", verifyFirebaseToken, async (req, res) => {
  const { uid } = req.user;
  const { id } = req.params;

  try {
    const [result] = await pool.query(
      `DELETE FROM saved_content WHERE id = ? AND user_id = ?`,
      [id, uid]
    );
    
    if (result.affectedRows === 0) {
      return res.status(404).json({ error: "Content not found" });
    }
    
    res.json({ success: true });
  } catch (error) {
    console.error("Error deleting saved content:", error);
    res.status(500).json({ error: "Failed to delete content" });
  }
});

//for saved hadiths

// Backend route
app.get('/api/user/saved-content/hadith', verifyFirebaseToken, async (req, res) => {
  const { uid } = req.user;
  
  try {
    const [results] = await pool.query(
      `SELECT * FROM saved_content 
       WHERE user_id = ? AND content_type = 'hadith'
       ORDER BY created_at DESC`,
      [uid]
    );
    res.json(results);
  } catch (error) {
    res.status(500).json({ error: "Failed to fetch hadiths" });
  }
});


//saving user plans
app.post('/api/user-plans', verifyFirebaseToken, async (req, res) => {
  try {
    const { uid } = req.user; // From verified token
    const { plan_id, duration } = req.body;

    if (!plan_id || !duration) {
      return res.status(400).json({ error: 'Missing required fields' });
    }

    // Format dates properly for MySQL
    const purchase_date = formatDateToMySQL(new Date());
    const expiry_date = formatDateToMySQL(calculateExpiryDate(duration));

    // Check if user already has this plan
    const [existingPlan] = await pool.query(
      'SELECT * FROM user_plans WHERE user_id = ? AND plan_id = ?',
      [uid, plan_id]
    );

    if (existingPlan.length > 0) {
      return res.status(400).json({ error: 'User already has this plan' });
    }

    const [result] = await pool.query(
      'INSERT INTO user_plans (user_id, plan_id, purchase_date, expiry_date, is_active) VALUES (?, ?, ?, ?, ?)',
      [uid, plan_id, purchase_date, expiry_date, true]
    );

    res.status(201).json({
      message: 'Plan saved successfully',
      id: result.insertId
    });
  } catch (error) {
    console.error('Error saving user plan:', error);
    res.status(500).json({ error: 'Failed to save user plan' });
  }
});

// ✅ Converts to MySQL DATETIME format
function formatDateToMySQL(date) {
  return date.toISOString().slice(0, 19).replace('T', ' ');
}

// ✅ Adds months based on duration
function calculateExpiryDate(duration) {
  const [value, unit] = duration.split(' ');
  const months = unit.includes('month') ? parseInt(value) : 
                unit.includes('year') ? parseInt(value) * 12 : 1;

  const date = new Date();
  date.setMonth(date.getMonth() + months);
  return date;
}

//for saving user books
app.post('/api/user-books', verifyFirebaseToken, async (req, res) => {
  try {
    const { uid } = req.user;
    const { book_ids } = req.body;

    if (!book_ids || !Array.isArray(book_ids)) {
      return res.status(400).json({ error: 'Missing or invalid book_ids' });
    }

    // Format purchase date to MySQL DATETIME
    const purchase_date = new Date().toISOString().slice(0, 19).replace('T', ' ');
    const values = book_ids.map(book_id => [uid, book_id, purchase_date]);

    const connection = await pool.getConnection();
    await connection.beginTransaction();

    try {
      // Check for existing books
      const [existingBooks] = await connection.query(
        'SELECT book_id FROM user_books WHERE user_id = ? AND book_id IN (?)',
        [uid, book_ids]
      );

      if (existingBooks.length > 0) {
        const existingIds = existingBooks.map(b => b.book_id);
        return res.status(400).json({ 
          error: 'User already owns some books',
          existing_ids: existingIds
        });
      }

      // Insert new books
      const [result] = await connection.query(
        'INSERT INTO user_books (user_id, book_id, purchase_date) VALUES ?',
        [values]
      );

      await connection.commit();

      res.status(201).json({ 
        message: 'Books purchased successfully',
        count: result.affectedRows
      });
    } catch (err) {
      await connection.rollback();
      throw err;
    } finally {
      connection.release();
    }
  } catch (error) {
    console.error('Error purchasing books:', error);
    res.status(500).json({ error: 'Failed to purchase books' });
  }
});


//for admin 

// Dashboard statistics endpoint
app.get('/api/stats', async (req, res) => {
  try {
    const [totalUsers] = await pool.query('SELECT COUNT(*) as total_users FROM users');
    const [activePlans] = await pool.query(
      'SELECT COUNT(*) as active_plans FROM user_plans WHERE is_active = 1'
    );
    const [booksSold] = await pool.query(
      'SELECT COUNT(*) as books_sold FROM user_books'
    );

    res.json({
      total_users: totalUsers[0].total_users,
      active_plans: activePlans[0].active_plans,
      books_sold: booksSold[0].books_sold
    });
  } catch (error) {
    console.error(error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// Get all users
app.get('/api/users', async (req, res) => {
  try {
    const [users] = await pool.query(`
      SELECT firebase_uid, name, email, created_at 
      FROM users 
      ORDER BY created_at DESC
      LIMIT 100
    `);
    res.json(users);
  } catch (error) {
    console.error(error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// Get all user books with details
app.get('/api/user_books', async (req, res) => {
  try {
    const [books] = await pool.query(`
      SELECT 
        ub.id, 
        ub.user_id, 
        b.title, 
        b.author, 
        b.price, 
        b.image_url,
        ub.purchase_date
      FROM user_books ub
      JOIN books b ON ub.book_id = b.id
      ORDER BY ub.purchase_date DESC
      LIMIT 100
    `);
    res.json(books);
  } catch (error) {
    console.error(error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// Get all user plans with details
app.get('/api/user_plans', async (req, res) => {
  try {
    const [plans] = await pool.query(`
      SELECT 
        up.id,
        up.user_id,
        lp.title,
        lp.teacher,
        lp.image,
        up.is_active,
        up.expiry_date,
        up.purchase_date
      FROM user_plans up
      JOIN learning_plans lp ON up.plan_id = lp.id
      ORDER BY up.purchase_date DESC
      LIMIT 100
    `);
    res.json(plans);
  } catch (error) {
    console.error(error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// Add this to your adminRoutes.js
app.get('/api/users/:userId/details', async (req, res) => {
  try {
    const userId = req.params.userId;

    // Get user basic info
    const [users] = await pool.query('SELECT * FROM users WHERE firebase_uid = ?', [userId]);
    if (users.length === 0) {
      return res.status(404).json({ error: 'User not found' });
    }
    const user = users[0];

    // Get user's plans
    const [plans] = await pool.query(`
      SELECT 
        up.*,
        lp.title as plan_title,
        lp.teacher,
        lp.price as plan_price,
        lp.image as plan_image,
        lp.category as plan_category
      FROM user_plans up
      JOIN learning_plans lp ON up.plan_id = lp.id
      WHERE up.user_id = ?
      ORDER BY up.purchase_date DESC
    `, [userId]);

    // Get user's books
    const [books] = await pool.query(`
      SELECT 
        ub.*,
        b.title as book_title,
        b.author,
        b.price as book_price,
        b.image_url as book_image,
        b.category as book_category
      FROM user_books ub
      JOIN books b ON ub.book_id = b.id
      WHERE ub.user_id = ?
      ORDER BY ub.purchase_date DESC
    `, [userId]);

    res.json({
      ...user,
      plans,
      books
    });
  } catch (error) {
    console.error(error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

//for deleting user post 
// DELETE route for posts
app.delete('/posts/:id', async (req, res) => {
  try {
    // First delete all comments associated with the post
    await pool.query('DELETE FROM comments WHERE post_id = ?', [req.params.id]);
    
    // Then delete the post
    await pool.query('DELETE FROM blog_posts WHERE post_id = ?', [req.params.id]);
    
    res.status(200).json({ message: 'Post deleted successfully' });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to delete post' });
  }
});

app.listen(PORT, () => {
  console.log(`✅ Server running on http://localhost:${PORT}`);
});
