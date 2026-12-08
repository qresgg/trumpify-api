const Album = require('../models/album.model');
const LibraryCollection = require('../models/libraryCollection.model');
const User = require('../models/user.model');
const { isValidObjectId, Types } = require('mongoose');
const { isDev } = require('../utils/isDev');
const { parseSearch, searchCatalog } = require('../services/catalogSearch');

const search = async (req, res) => {
    let options;
    try {
        options = parseSearch(req.query, req.params);
    } catch (error) {
        return res.status(400).json({ message: error.message });
    }
    if (!req.user?.id || !isValidObjectId(req.user.id)) {
        return res.status(401).json({ message: 'User not authenticated' });
    }
    try {
        const results = await searchCatalog(options, new Types.ObjectId(String(req.user.id)));
        return res.status(200).json(results);
    } catch (error) {
        console.error('Search error:', error.message);
        if (error.code === 50) return res.status(503).json({ message: 'Search timed out. Try a more specific query.' });
        return res.status(500).json({ message: isDev ? error.message : 'Something went wrong. Please try again later.' });
    }
};

// Keep the previous export for compatibility. The current API uses getAlbumById.
const searchAlbumById = async (req, res) => {
    try {
        const { id } = req.params;
        if (!req.user?.id) return res.status(401).json({ message: 'User not authenticated' });
        if (!isValidObjectId(id)) return res.status(400).json({ message: 'Invalid album ID' });
        const album = await Album.findById(id).populate('songs').lean();
        if (!album) return res.status(404).json({ message: 'Album is not found' });
        const user = await User.findById(req.user.id).select('library_collection').lean();
        const library = user?.library_collection ? await LibraryCollection.findById(user.library_collection).select('liked').lean() : null;
        const likedSongs = new Set((library?.liked?.songs || []).map(String));
        const likedAlbums = new Set((library?.liked?.albums || []).map(String));
        return res.status(200).json({
            ...album,
            is_liked: likedAlbums.has(String(album._id)),
            songs: (album.songs || []).filter(Boolean).map(song => ({ ...song, is_liked: likedSongs.has(String(song._id)) }))
        });
    } catch (error) {
        return res.status(500).json({ message: isDev ? error.message : 'Something went wrong. Please try again later.' });
    }
};

module.exports = { search, searchAlbumById };
