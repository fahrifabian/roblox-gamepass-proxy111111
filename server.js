const express = require('express');
const { createProxyMiddleware } = require('http-proxy-middleware');
const cors = require('cors');
const rateLimit = require('express-rate-limit');
require('dotenv').config();

const app = express();
const PORT = process.env.PORT || 3000;

// Middleware
app.use(cors({
    origin: process.env.ALLOWED_ORIGINS?.split(',') || '*',
    methods: ['GET', 'POST', 'PUT', 'DELETE', 'PATCH'],
    allowedHeaders: ['Content-Type', 'Authorization', 'X-CSRF-TOKEN', 'Cookie']
}));

app.use(express.json());

// Rate limiting
const limiter = rateLimit({
    windowMs: 15 * 60 * 1000, // 15 minutes
    max: 1000, // limit each IP to 1000 requests per windowMs
    message: {
        error: 'Too many requests from this IP, please try again later.',
        retryAfter: '15 minutes'
    }
});

app.use(limiter);

// Logging middleware
app.use((req, res, next) => {
    console.log(`${new Date().toISOString()} - ${req.method} ${req.url}`);
    next();
});

// Health check endpoint
app.get('/health', (req, res) => {
    res.json({ 
        status: 'OK', 
        timestamp: new Date().toISOString(),
        uptime: process.uptime()
    });
});

// Roblox API endpoints mapping
const ROBLOX_ENDPOINTS = {
    // Users API
    users: 'https://users.roblox.com',
    // Games API
    games: 'https://games.roblox.com',
    // Catalog API
    catalog: 'https://catalog.roblox.com',
    // Avatar API
    avatar: 'https://avatar.roblox.com',
    // Groups API
    groups: 'https://groups.roblox.com',
    // Thumbnails API
    thumbnails: 'https://thumbnails.roblox.com',
    // Economy API
    economy: 'https://economy.roblox.com',
    // Friends API
    friends: 'https://friends.roblox.com',
    // Inventory API
    inventory: 'https://inventory.roblox.com',
    // Presence API
    presence: 'https://presence.roblox.com'
};

// Create proxy middleware for each Roblox API
Object.keys(ROBLOX_ENDPOINTS).forEach(apiName => {
    const targetUrl = ROBLOX_ENDPOINTS[apiName];
    
    app.use(`/api/${apiName}`, createProxyMiddleware({
        target: targetUrl,
        changeOrigin: true,
        pathRewrite: {
            [`^/api/${apiName}`]: ''
        },
        onProxyReq: (proxyReq, req, res) => {
            // Add User-Agent header
            proxyReq.setHeader('User-Agent', 'RobloxProxy/1.0.0');
            
            // Forward cookies if available
            if (req.headers.cookie) {
                proxyReq.setHeader('Cookie', req.headers.cookie);
            }
            
            // Handle JSON body for POST/PUT requests
            if (req.body && (req.method === 'POST' || req.method === 'PUT' || req.method === 'PATCH')) {
                const bodyData = JSON.stringify(req.body);
                proxyReq.setHeader('Content-Type', 'application/json');
                proxyReq.setHeader('Content-Length', Buffer.byteLength(bodyData));
                proxyReq.write(bodyData);
            }
        },
        onProxyRes: (proxyRes, req, res) => {
            // Add custom headers to response
            proxyRes.headers['X-Proxy-By'] = 'RobloxProxy';
            
            // Handle CORS
            proxyRes.headers['Access-Control-Allow-Origin'] = '*';
            proxyRes.headers['Access-Control-Allow-Methods'] = 'GET, POST, PUT, DELETE, PATCH, OPTIONS';
            proxyRes.headers['Access-Control-Allow-Headers'] = 'Content-Type, Authorization, X-CSRF-TOKEN, Cookie';
        },
        onError: (err, req, res) => {
            console.error('Proxy Error:', err);
            res.status(500).json({
                error: 'Proxy request failed',
                message: err.message,
                endpoint: req.url
            });
        }
    }));
});

// Generic Roblox API proxy (fallback)
app.use('/api/roblox/*', createProxyMiddleware({
    target: 'https://api.roblox.com',
    changeOrigin: true,
    pathRewrite: {
        '^/api/roblox': ''
    }
}));

// Custom endpoints for common operations
app.get('/api/user/:userId', async (req, res) => {
    try {
        const { userId } = req.params;
        
        // Example: Get user info
        const userResponse = await fetch(`${ROBLOX_ENDPOINTS.users}/v1/users/${userId}`);
        const userData = await userResponse.json();
        
        if (!userResponse.ok) {
            return res.status(userResponse.status).json(userData);
        }
        
        // Get user avatar
        const avatarResponse = await fetch(`${ROBLOX_ENDPOINTS.thumbnails}/v1/users/avatar-headshot?userIds=${userId}&size=420x420&format=Png`);
        const avatarData = await avatarResponse.json();
        
        res.json({
            user: userData,
            avatar: avatarData.data?.[0] || null,
            timestamp: new Date().toISOString()
        });
        
    } catch (error) {
        console.error('User fetch error:', error);
        res.status(500).json({
            error: 'Failed to fetch user data',
            message: error.message
        });
    }
});

// Game search endpoint
app.get('/api/search/games', async (req, res) => {
    try {
        const { keyword, limit = 10 } = req.query;
        
        if (!keyword) {
            return res.status(400).json({
                error: 'Missing keyword parameter'
            });
        }
        
        const searchResponse = await fetch(
            `${ROBLOX_ENDPOINTS.games}/v1/games/list?model.keyword=${encodeURIComponent(keyword)}&model.maxRows=${limit}`
        );
        
        const searchData = await searchResponse.json();
        
        if (!searchResponse.ok) {
            return res.status(searchResponse.status).json(searchData);
        }
        
        res.json(searchData);
        
    } catch (error) {
        console.error('Game search error:', error);
        res.status(500).json({
            error: 'Failed to search games',
            message: error.message
        });
    }
});

// Get user gamepasses with pagination
app.get('/api/user/:userId/gamepasses', async (req, res) => {
    try {
        const { userId } = req.params;
        const { limit = 50, getAllPages = false } = req.query;
        
        let allGamepasses = [];
        let cursor = '';
        let hasMore = true;
        let pageCount = 0;
        const maxPages = getAllPages === 'true' ? Infinity : 1;
        
        while (hasMore && pageCount < maxPages) {
            const url = `https://www.roblox.com/users/inventory/list-json?assetTypeId=34&cursor=${cursor}&itemsPerPage=${limit}&pageNumber=1&userId=${userId}`;
            
            console.log(`Fetching gamepasses page ${pageCount + 1} for user ${userId}...`);
            
            const response = await fetch(url, {
                headers: {
                    'User-Agent': 'RobloxProxy/1.0.0',
                    'Accept': 'application/json'
                }
            });
            
            if (!response.ok) {
                return res.status(response.status).json({
                    error: 'Failed to fetch gamepasses',
                    status: response.status,
                    message: `Roblox API returned ${response.status}`
                });
            }
            
            const data = await response.json();
            
            if (data.Data && data.Data.Items) {
                allGamepasses = allGamepasses.concat(data.Data.Items);
            }
            
            // Check if there are more pages
            hasMore = data.Data && data.Data.nextPageCursor && data.Data.nextPageCursor !== cursor;
            cursor = data.Data?.nextPageCursor || '';
            pageCount++;
            
            // Add delay to prevent rate limiting
            if (hasMore && pageCount < maxPages) {
                await new Promise(resolve => setTimeout(resolve, 100));
            }
        }
        
        res.json({
            userId: parseInt(userId),
            totalGamepasses: allGamepasses.length,
            pagesLoaded: pageCount,
            gamepasses: allGamepasses.map(gamepass => ({
                id: gamepass.Item?.AssetId,
                name: gamepass.Item?.Name,
                price: gamepass.Item?.PriceInRobux,
                isForSale: gamepass.Item?.IsForSale,
                created: gamepass.Item?.Created,
                updated: gamepass.Item?.Updated,
                creator: {
                    id: gamepass.Creator?.Id,
                    name: gamepass.Creator?.Name,
                    type: gamepass.Creator?.CreatorType
                },
                thumbnail: gamepass.Thumbnail || null
            })),
            metadata: {
                fetchedAt: new Date().toISOString(),
                hasMorePages: hasMore,
                lastCursor: cursor
            }
        });
        
    } catch (error) {
        console.error('Gamepass fetch error:', error);
        res.status(500).json({
            error: 'Failed to fetch user gamepasses',
            message: error.message
        });
    }
});

// Get game details with place info
app.get('/api/game/details', async (req, res) => {
    try {
        const { placeIds, universeIds } = req.query;
        
        if (!placeIds && !universeIds) {
            return res.status(400).json({
                error: 'Missing placeIds or universeIds parameter'
            });
        }
        
        let gameDetails = {};
        
        // Get place details if placeIds provided
        if (placeIds) {
            const placeUrl = `${ROBLOX_ENDPOINTS.games}/v1/games/multiget-place-details?placeIds=${placeIds}`;
            const placeResponse = await fetch(placeUrl);
            
            if (placeResponse.ok) {
                gameDetails.places = await placeResponse.json();
            }
        }
        
        // Get universe details if universeIds provided
        if (universeIds) {
            const universeUrl = `${ROBLOX_ENDPOINTS.games}/v1/games?universeIds=${universeIds}`;
            const universeResponse = await fetch(universeUrl);
            
            if (universeResponse.ok) {
                gameDetails.universes = await universeResponse.json();
            }
        }
        
        res.json(gameDetails);
        
    } catch (error) {
        console.error('Game details fetch error:', error);
        res.status(500).json({
            error: 'Failed to fetch game details',
            message: error.message
        });
    }
});

// Get gamepasses for specific game/universe
app.get('/api/game/:universeId/gamepasses', async (req, res) => {
    try {
        const { universeId } = req.params;
        const { limit = 50 } = req.query;
        
        const url = `${ROBLOX_ENDPOINTS.games}/v1/games/${universeId}/game-passes?limit=${limit}`;
        
        const response = await fetch(url);
        
        if (!response.ok) {
            return res.status(response.status).json({
                error: 'Failed to fetch game gamepasses',
                status: response.status
            });
        }
        
        const data = await response.json();
        
        res.json({
            universeId: parseInt(universeId),
            gamepasses: data.data || [],
            nextPageCursor: data.nextPageCursor,
            previousPageCursor: data.previousPageCursor,
            metadata: {
                fetchedAt: new Date().toISOString(),
                total: data.data?.length || 0
            }
        });
        
    } catch (error) {
        console.error('Game gamepass fetch error:', error);
        res.status(500).json({
            error: 'Failed to fetch game gamepasses',
            message: error.message
        });
    }
});

// Bulk gamepass validation endpoint
app.post('/api/gamepasses/validate', async (req, res) => {
    try {
        const { userId, gamepassIds } = req.body;
        
        if (!userId || !gamepassIds || !Array.isArray(gamepassIds)) {
            return res.status(400).json({
                error: 'Missing userId or gamepassIds array'
            });
        }
        
        const validationResults = [];
        
        // Check each gamepass in batches
        const batchSize = 10;
        for (let i = 0; i < gamepassIds.length; i += batchSize) {
            const batch = gamepassIds.slice(i, i + batchSize);
            
            const batchPromises = batch.map(async (gamepassId) => {
                try {
                    const url = `${ROBLOX_ENDPOINTS.inventory}/v1/users/${userId}/items/GamePass/${gamepassId}`;
                    const response = await fetch(url);
                    
                    return {
                        gamepassId: gamepassId,
                        owned: response.ok,
                        status: response.status
                    };
                } catch (error) {
                    return {
                        gamepassId: gamepassId,
                        owned: false,
                        error: error.message
                    };
                }
            });
            
            const batchResults = await Promise.all(batchPromises);
            validationResults.push(...batchResults);
            
            // Add delay between batches
            if (i + batchSize < gamepassIds.length) {
                await new Promise(resolve => setTimeout(resolve, 200));
            }
        }
        
        res.json({
            userId: parseInt(userId),
            results: validationResults,
            summary: {
                total: gamepassIds.length,
                owned: validationResults.filter(r => r.owned).length,
                notOwned: validationResults.filter(r => !r.owned).length
            },
            validatedAt: new Date().toISOString()
        });
        
    } catch (error) {
        console.error('Gamepass validation error:', error);
        res.status(500).json({
            error: 'Failed to validate gamepasses',
            message: error.message
        });
    }
});

// API documentation endpoint
app.get('/api/docs', (req, res) => {
    res.json({
        name: 'Roblox API Proxy Server',
        version: '1.0.0',
        endpoints: {
            health: 'GET /health - Server health check',
            user: 'GET /api/user/:userId - Get user info with avatar',
            userGamepasses: 'GET /api/user/:userId/gamepasses?getAllPages=true - Get user gamepasses with pagination',
            gameDetails: 'GET /api/game/details?placeIds=X&universeIds=Y - Get game details',
            gameGamepasses: 'GET /api/game/:universeId/gamepasses - Get gamepasses for specific game',
            validateGamepasses: 'POST /api/gamepasses/validate - Bulk validate gamepass ownership',
            search: 'GET /api/search/games?keyword=X&limit=Y - Search games',
            proxy: {
                users: '/api/users/* - Proxy to users.roblox.com',
                games: '/api/games/* - Proxy to games.roblox.com',
                catalog: '/api/catalog/* - Proxy to catalog.roblox.com',
                avatar: '/api/avatar/* - Proxy to avatar.roblox.com',
                groups: '/api/groups/* - Proxy to groups.roblox.com',
                thumbnails: '/api/thumbnails/* - Proxy to thumbnails.roblox.com',
                economy: '/api/economy/* - Proxy to economy.roblox.com',
                friends: '/api/friends/* - Proxy to friends.roblox.com',
                inventory: '/api/inventory/* - Proxy to inventory.roblox.com',
                presence: '/api/presence/* - Proxy to presence.roblox.com',
                generic: '/api/roblox/* - Generic proxy to api.roblox.com'
            }
        },
        examples: {
            getUserInfo: `/api/user/1`,
            getUserGamepasses: `/api/user/1/gamepasses?getAllPages=true&limit=100`,
            gameDetails: `/api/game/details?placeIds=1818&universeIds=13058`,
            gameGamepasses: `/api/game/13058/gamepasses?limit=50`,
            validateGamepasses: `POST /api/gamepasses/validate with body: {"userId": 1, "gamepassIds": [123, 456]}`,
            searchGames: `/api/search/games?keyword=simulator&limit=5`,
            getUserFriends: `/api/friends/v1/users/1/friends`,
            getGameThumbnails: `/api/thumbnails/v1/games/icons?universeIds=13058&size=512x512&format=Png`
        }
    });
});

// 404 handler
app.use('*', (req, res) => {
    res.status(404).json({
        error: 'Endpoint not found',
        message: 'Please check /api/docs for available endpoints',
        requestedPath: req.originalUrl
    });
});

// Error handler
app.use((error, req, res, next) => {
    console.error('Server Error:', error);
    res.status(500).json({
        error: 'Internal server error',
        message: error.message
    });
});

// Start server
app.listen(PORT, () => {
    console.log(`🚀 Roblox Proxy Server running on http://localhost:${PORT}`);
    console.log(`📚 API Documentation: http://localhost:${PORT}/api/docs`);
    console.log(`❤️  Health Check: http://localhost:${PORT}/health`);
});