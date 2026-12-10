const mongoose = require('mongoose');
const Artist = require('../models/artist.model');
const User = require('../models/user.model');
const Song = require('../models/song.model');
const Album = require('../models/album.model')
const LibraryCollection = require('../models/libraryCollection.model');
const { findUserById, findLibraryCollectionById, findLibraryCollectionByUserId, findSongById} = require("../services/search.main");
const { findArtistById, findArtistByName } = require("../services/search.main");
const { findAlbumById } = require("../services/search.main");
const { verifyPassword } = require("../services/useful.fragment")

const { createArtist } = require("../services/create.main");
const {buildArtistData, buildArtistForeignData} = require("../utils/pattern/response.pattern");

require('dotenv').config();
const isDev = process.env.NODE_ENV !== 'production'

const getArtistById = async (req, res) => {
    try {
        const { id } = req.params;
        if (!mongoose.isValidObjectId(id)) return res.status(400).json({ message: 'Invalid artist ID' });
        const artist = await Artist.findById(id);
        if (!artist) return res.status(404).json({ message: 'Artist not found' });
        const isOwner = String(artist.user_id) === String(req.user.id);
        const profile = isOwner ? buildArtistData(artist) : buildArtistForeignData(artist);
        res.json({ ...profile, edit_permission: isOwner });
    } catch (error) {
        console.error('Server error', error);
        res.status(500).json({ error: isDev ? error.message : 'Something went wrong. Please try again later.' });
    }
};

const registerArtist = async (req, res) => {
    try {
        const { artistName, bio, password, region, privacy } = req.body;
        const userId = req.user.id;

        const regionFormatted = {
            region: region,
            privacy: privacy ? 'private' : 'public'
        }

        const user = await findUserById(userId);
        await verifyPassword( password, user.password_hash );
        await findArtistByName(artistName);

        if (user.artist_profile) {
            return res.status(400).json({ message: 'You already have an artist profile' });
        }
        
        const newArtist = await createArtist(user, artistName, bio, regionFormatted);

        res.status(201).json({ message: 'Artist profile created successfully', artist: newArtist });
    } catch (error) {
        console.error('Error creating artist profile:', error);
        res.status(500).json({ error: isDev ? error.message : "Something went wrong. Please try again later." });
    }
}

const getPopularSongs = async (req, res) => {
    try {
        const { id } = req.params;
        const userId = req.user.id;

        const artist = await findArtistById(id);
        if (!artist) return res.status(404).json({ message: 'Artist not found' });

        const [library, result] = await Promise.all([
            LibraryCollection.findOne({ user_id: req.user.id }).select('liked.songs').lean(),
            Song.find({ artist: id }).sort({ playback: -1, created_at: -1 }).limit(10).lean()
        ]);

        const likedSongs = new Set((library?.liked?.songs ?? []).map(song => String(song._id ?? song)));
        return res.status(200).json(result.map(song => ({
            ...song,
            artist_name: artist.artist_name,
            is_liked: likedSongs.has(String(song._id))
        })));
    } catch (error) {
        console.error('Error getting popular songs:', error);
        return res.status(500).json({ error: isDev ? error.message : 'Something went wrong. Please try again later.' });
    }
};

const getArtistReleases = async (req, res) => {
    try {
        const { id } = req.params;
        const userId = req.user.id;

        const artist = await findArtistById(id);

        const library = await findLibraryCollectionByUserId(userId);
        const likedSongs = new Set(
            library.liked.songs.map(song => song._id.toString())
        );

        const singles = await Song.find({ artist: artist._id, type: { $ne: 'Album' } })
            .populate('features')
            .lean()
            .exec();

        const albums = await Album.find({ artist: artist._id })
            .populate({
                path: 'songs',
                populate: { path: 'features' }
            })
            .lean()
            .exec();

        const albumSongs = albums.flatMap(album => {
            const songs = (album.songs || []).slice(0, 2);
            return songs.map(song => ({
                ...song,
                albumTitle: album.title,
                type: 'Album',
                is_liked: likedSongs?.has(song._id.toString())
            }));
        });

        const albumsWithType = albums.map(album => ({ ...album, type: 'album' }));

        const allReleases = [
            ...albumsWithType,
            ...singles.map(single => ({ ...single, type: 'single' })),
            ...albumSongs
        ];

        allReleases.sort((a, b) => new Date(b.created_at) - new Date(a.created_at));

        if (!allReleases.length) {
            return res.status(200).json({ message: 'No releases found for this artist' });
        } else {
            return res.status(200).json(allReleases);
        }
    } catch (error) {
        console.error('Error getting artist releases:', error);
        res.status(500).json({
            error: isDev ? error.message : "Something went wrong. Please try again later."
        });
    }
};

const getPopularMix = async (req, res) => {
    try {
        const { id } = req.params;
        if (!id) return res.status(400).json({ message: 'Artist ID is required' });

        const artist = await findArtistById(id);
        if (!artist) return res.status(404).json({ message: 'Artist not found' });

        const songs = await Song.find({ artist: id })
            .sort({ playback: -1 })
            .limit(10);

        if (!songs.length) return res.status(404).json({ message: 'No popular songs found for this artist' });
        res.json(songs);
    } catch (error) {
        console.error('Error fetching popular mix:', error);
        res.status(500).json({ error: isDev ? error.message : "Something went wrong. Please try again later." });
    }
}

const getSinglesMix = async (req, res) => {
    try {
        const { id } = req.params;
        if (!id) return res.status(400).json({ message: 'Artist ID is required' });

        const artist = await findArtistById(id);
        if (!artist) return res.status(404).json({ message: 'Artist not found' });

        const singles = await Song.find({ artist: id, type: 'single' })
            .sort({ created_at: -1 })
            .limit(10);

        if (!singles.length) return res.status(404).json({ message: 'No singles found for this artist' });
        res.json(singles);
    } catch (error) {
        console.error('Error fetching singles:', error);
        res.status(500).json({ error: isDev ? error.message : "Something went wrong. Please try again later." });
    }
}

const getAlbumsMix = async (req, res) => {
    try {
        const { id } = req.params;
        if (!id) return res.status(400).json({ message: 'Artist ID is required' });

        const artist = await findArtistById(id);
        if (!artist) return res.status(404).json({ message: 'Artist not found' });

        const albums = await Album.find({ artist: id })
            .sort({ created_at: -1 })
            .limit(10);

        if (!albums.length) return res.status(404).json({ message: 'No albums found for this artist' });
        res.json(albums);
    } catch (error) {
        console.error('Error fetching albums:', error);
        res.status(500).json({ error: isDev ? error.message : "Something went wrong. Please try again later." });
    }
}

module.exports = { registerArtist, getPopularSongs, getArtistReleases, getArtistById };