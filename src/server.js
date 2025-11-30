const express = require('express');
const path = require('path');
const session = require('express-session');
require('dotenv').config();
const { sql, getPool } = require('./config/db');

const app = express();

// View + static
app.set('view engine', 'ejs');
app.set('views', path.join(__dirname, '..', 'views'));
app.use(express.static(path.join(__dirname, '..', 'public')));
app.use(express.urlencoded({ extended: true }));

// Session cho Login/Logout
app.use(
  session({
    secret: process.env.SESSION_SECRET || 'secret',
    resave: false,
    saveUninitialized: false
  })
);

function requireLogin(req, res, next) {
  if (!req.session.user) return res.redirect('/login');
  next();
}

// ========== AUTH ==========

app.get('/', (req, res) => {
  res.redirect('/login');
});

app.get('/login', (req, res) => {
  if (req.session.user) return res.redirect('/boards');
  res.render('auth/login', { error: null });
});

app.post('/login', (req, res) => {
  const { username, password } = req.body;

  // Login đúng theo đề: user sManager, pass giống DB_PASSWORD
  if (username === 'sManager' && password === process.env.DB_PASSWORD) {
    req.session.user = { username };
    return res.redirect('/boards');
  }

  res.render('auth/login', { error: 'Sai username hoặc password' });
});

app.post('/logout', (req, res) => {
  req.session.destroy(() => {
    res.redirect('/login');
  });
});

// ========== BOARDS LIST (Data Retrieval + Filter + Sort) ==========

app.get('/boards', requireLogin, async (req, res) => {
  const { search, workspaceId, sort, success, error } = req.query;

  try {
    const pool = await getPool();

    // Workspaces cho filter + form tạo board
    const wsResult = await pool.request().query(`
      SELECT workspace_id AS id, name
      FROM Workspace
      ORDER BY name
    `);
    const workspaces = wsResult.recordset;

    let query = `
      SELECT 
        b.board_id AS id,
        b.name,
        b.description,
        CONVERT(varchar(10), b.time_created, 120) AS createdAt,
        w.name AS workspaceName,
        w.workspace_id AS workspaceId
      FROM Board b
      JOIN Workspace w ON b.workspace_id = w.workspace_id
      WHERE 1 = 1
    `;

    const request = pool.request();

    if (workspaceId && workspaceId !== 'all') {
      query += ' AND w.workspace_id = @workspaceId';
      request.input('workspaceId', sql.UniqueIdentifier, workspaceId);
    }

    if (search && search.trim() !== '') {
      query += ' AND b.name LIKE @search';
      request.input('search', sql.NVarChar, `%${search}%`);
    }

    if (sort === 'created_desc') {
      query += ' ORDER BY b.time_created DESC';
    } else {
      query += ' ORDER BY b.time_created ASC';
    }

    const boardsResult = await request.query(query);

    res.render('boards/list', {
      boards: boardsResult.recordset,
      workspaces,
      search: search || '',
      workspaceId: workspaceId || 'all',
      sort: sort || 'created_asc',
      success: success || '',
      error: error || ''
    });
  } catch (err) {
    console.error('Error loading boards:', err);
    res.status(500).send('Error loading boards');
  }
});

// ========== CREATE BOARD (C trong CRUD) ==========

app.post('/boards/create', requireLogin, async (req, res) => {
  const { name, description, workspaceId } = req.body;

  if (!name || !workspaceId) {
    return res.redirect(
      '/boards?error=' +
        encodeURIComponent('Tên board và workspace là bắt buộc')
    );
  }

  try {
    const pool = await getPool();
    await pool
      .request()
      .input('name', sql.NVarChar, name)
      .input('description', sql.NVarChar, description || null)
      .input('workspaceId', sql.UniqueIdentifier, workspaceId)
      .query(`
        INSERT INTO Board (board_id, name, description, time_created, workspace_id)
        VALUES (NEWID(), @name, @description, GETDATE(), @workspaceId)
      `);

    res.redirect(
      '/boards?success=' + encodeURIComponent('Tạo board mới thành công')
    );
  } catch (err) {
    console.error('Error creating board:', err);
    res.redirect(
      '/boards?error=' +
        encodeURIComponent('Không thể tạo board. Vui lòng thử lại.')
    );
  }
});

// ========== EDIT BOARD (U trong CRUD) ==========

app.get('/boards/:id/edit', requireLogin, async (req, res) => {
  const boardId = req.params.id;

  try {
    const pool = await getPool();

    const boardResult = await pool
      .request()
      .input('boardId', sql.UniqueIdentifier, boardId)
      .query(`
        SELECT 
          b.board_id AS id,
          b.name,
          b.description,
          b.workspace_id
        FROM Board b
        WHERE b.board_id = @boardId
      `);

    if (boardResult.recordset.length === 0) {
      return res.status(404).send('Board not found');
    }

    const wsResult = await pool.request().query(`
      SELECT workspace_id AS id, name
      FROM Workspace
      ORDER BY name
    `);

    res.render('boards/edit', {
      board: boardResult.recordset[0],
      workspaces: wsResult.recordset,
      error: req.query.error || ''
    });
  } catch (err) {
    console.error('Error loading board for edit:', err);
    res.status(500).send('Error loading board for edit');
  }
});

app.post('/boards/:id/update', requireLogin, async (req, res) => {
  const boardId = req.params.id;
  const { name, description, workspaceId } = req.body;

  if (!name || !workspaceId) {
    return res.redirect(
      `/boards/${boardId}/edit?error=` +
        encodeURIComponent('Tên board và workspace là bắt buộc')
    );
  }

  try {
    const pool = await getPool();

    await pool
      .request()
      .input('boardId', sql.UniqueIdentifier, boardId)
      .input('name', sql.NVarChar, name)
      .input('description', sql.NVarChar, description || null)
      .input('workspaceId', sql.UniqueIdentifier, workspaceId)
      .query(`
        UPDATE Board
        SET name = @name,
            description = @description,
            workspace_id = @workspaceId
        WHERE board_id = @boardId
      `);

    res.redirect(
      '/boards?success=' + encodeURIComponent('Cập nhật board thành công')
    );
  } catch (err) {
    console.error('Error updating board:', err);
    res.redirect(
      `/boards/${boardId}/edit?error=` +
        encodeURIComponent('Không thể cập nhật board')
    );
  }
});

// ========== DELETE BOARD (D trong CRUD) ==========

app.post('/boards/:id/delete', requireLogin, async (req, res) => {
  const boardId = req.params.id;

  try {
    const pool = await getPool();

    // Xoá Card -> List -> Board để tránh lỗi FK
    await pool
      .request()
      .input('boardId', sql.UniqueIdentifier, boardId)
      .query(`
        DELETE c
        FROM Card c
        JOIN List l ON c.list_id = l.list_id
        WHERE l.board_id = @boardId;

        DELETE FROM List WHERE board_id = @boardId;
        DELETE FROM Board WHERE board_id = @boardId;
      `);

    res.redirect(
      '/boards?success=' + encodeURIComponent('Đã xoá board thành công')
    );
  } catch (err) {
    console.error('Error deleting board:', err);
    res.redirect(
      '/boards?error=' +
        encodeURIComponent('Không thể xoá board. Vui lòng thử lại.')
    );
  }
});

// ========== BOARD DETAIL (R trong CRUD, màn join ≥ 2 bảng) ==========

app.get('/boards/:id', requireLogin, async (req, res) => {
  const boardId = req.params.id;

  try {
    const pool = await getPool();

    const boardResult = await pool
      .request()
      .input('boardId', sql.UniqueIdentifier, boardId)
      .query(`
        SELECT 
          b.board_id AS id,
          b.name,
          b.description,
          w.name AS workspaceName
        FROM Board b
        JOIN Workspace w ON b.workspace_id = w.workspace_id
        WHERE b.board_id = @boardId
      `);

    if (boardResult.recordset.length === 0) {
      return res.status(404).send('Board not found');
    }

    const board = boardResult.recordset[0];

    const listsResult = await pool
      .request()
      .input('boardId', sql.UniqueIdentifier, boardId)
      .query(`
        SELECT list_id AS id, name
        FROM List
        WHERE board_id = @boardId
        ORDER BY name
      `);

    const lists = listsResult.recordset;
    let listsWithCards = [];

    if (lists.length > 0) {
      const listIds = lists.map((l) => `'${l.id}'`).join(',');

      const cardsResult = await pool.request().query(`
        SELECT 
          card_id AS id,
          list_id,
          title,
          description
        FROM Card
        WHERE list_id IN (${listIds})
      `);

      const cardsByList = cardsResult.recordset.reduce((acc, c) => {
        if (!acc[c.list_id]) acc[c.list_id] = [];
        acc[c.list_id].push(c);
        return acc;
      }, {});

      listsWithCards = lists.map((l) => ({
        ...l,
        cards: cardsByList[l.id] || []
      }));
    } else {
      listsWithCards = lists.map((l) => ({ ...l, cards: [] }));
    }

    res.render('boards/detail', {
      board,
      workspaceName: board.workspaceName,
      lists: listsWithCards
    });
  } catch (err) {
    console.error('Error loading board detail:', err);
    res.status(500).send('Error loading board detail');
  }
});

// ========== REPORT: CALL STORED PROCEDURE ==========

app.get('/reports/board-stats', requireLogin, async (req, res) => {
  const { workspaceId } = req.query;

  try {
    const pool = await getPool();

    const wsResult = await pool.request().query(`
      SELECT workspace_id AS id, name
      FROM Workspace
      ORDER BY name
    `);
    const workspaces = wsResult.recordset;

    const request = pool.request();
    if (workspaceId && workspaceId !== 'all') {
      request.input('workspace_id', sql.UniqueIdentifier, workspaceId);
    } else {
      request.input('workspace_id', sql.UniqueIdentifier, null);
    }

    const statsResult = await request.execute('sp_GetBoardStats');

    res.render('reports/board-stats', {
      workspaces,
      workspaceId: workspaceId || 'all',
      stats: statsResult.recordset
    });
  } catch (err) {
    console.error('Error loading board stats:', err);
    res.status(500).send('Error loading board stats');
  }
});

// Test DB
app.get('/test-db', async (req, res) => {
  try {
    const pool = await getPool();
    const result = await pool.request().query('SELECT GETDATE() AS now');
    res.send(result.recordset);
  } catch (err) {
    res.send(err);
  }
});

const PORT = 3000;
app.listen(PORT, () => {
  console.log(`App running at http://localhost:${PORT}`);
});
