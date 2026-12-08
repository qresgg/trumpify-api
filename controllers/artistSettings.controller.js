const Artist = require('../models/artist.model');
const Album = require('../models/album.model');
const Ref = require('../models/ref.model');
const { buildArtistData } = require('../utils/pattern/response.pattern');
const { isValidBio } = require('../utils/validation');

const getArtistSettings = async (req, res) => {
    try {
        const artist = await Artist.findOne({ user_id: req.user.id });
        if (!artist) return res.status(404).json({ message: 'Artist profile not found' });
        res.json(buildArtistData(artist));
    } catch (error) {
        console.error('Artist settings:', error);
        res.status(500).json({ message: 'Failed to load artist settings' });
    }
};

const updateArtistSettings = async (req, res) => {
    try {
        const artist = await Artist.findOne({ user_id: req.user.id });
        if (!artist) return res.status(404).json({ message: 'Artist profile not found' });
        const { artistName, bio, regionCode, privacyRegion } = req.body || {};
        if (typeof artistName !== 'string' || !/^[\w .@()-]{2,30}$/.test(artistName.trim())) {
            return res.status(400).json({ message: 'Invalid artist name' });
        }
        if (typeof bio !== 'string' || (bio.trim() && !isValidBio(bio.trim()))) {
            return res.status(400).json({ message: 'Invalid biography (maximum 1000 characters)' });
        }
        if (typeof privacyRegion !== 'boolean') {
            return res.status(400).json({ message: 'Invalid region privacy' });
        }
        const name = artistName.trim();
        if (await Artist.exists({ name, _id: { $ne: artist._id } })) {
            return res.status(409).json({ message: 'Artist name is already taken' });
        }
        let region = artist.region?.region;
        if (regionCode != null && typeof regionCode !== 'string') {
            return res.status(400).json({ message: 'Invalid region' });
        }
        if (regionCode && regionCode !== region?.code) {
            const reference = await Ref.findOne({}, 'regions').lean();
            const selected = reference?.regions?.find(item => item.code === regionCode);
            if (!selected) return res.status(400).json({ message: 'Invalid region' });
            region = { id: selected.id, code: selected.code, country: selected.country, language: selected.language };
        }
        if (!region && !privacyRegion) {
            return res.status(400).json({ message: 'Select a region before making it public' });
        }
        artist.name = name;
        artist.bio = bio.trim();
        artist.region = { region, privacy: privacyRegion ? 'private' : 'public' };
        await artist.save();
        // Existing albums store a denormalized artist name.
        await Album.updateMany({ artist: artist._id, artist_name: { $ne: name } }, { $set: { artist_name: name } });
        res.json(buildArtistData(artist));
    } catch (error) {
        if (error.code === 11000) return res.status(409).json({ message: 'Artist name is already taken' });
        console.error('Artist settings:', error);
        res.status(500).json({ message: 'Failed to save artist settings. Reload before retrying if changes were partially saved.' });
    }
};

module.exports = { getArtistSettings, updateArtistSettings };
