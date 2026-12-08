const Artist = require('../models/artist.model');
const Song = require('../models/song.model');
const Album = require('../models/album.model');
const User = require('../models/user.model');
const LibraryCollection = require('../models/libraryCollection.model');

const TYPES = ['Artist', 'Song', 'Album', 'User'];
const escapeRegex = value => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const asText = field => ({ $ifNull: [field, ''] });
const matches = (input, regex) => ({ $regexMatch: { input, regex, options: 'i' } });

const parseSearch = (query = {}, params = {}) => {
    const raw = query.q ?? query.name ?? query.id ?? params.id ?? '';
    if (typeof raw !== 'string') throw new Error('Search term must be a string');
    const term = raw.trim().replace(/\s+/g, ' ');
    if (term.length > 100) throw new Error('Search term is too long (max 100 characters)');
    const tokens = [...new Set(term.split(' ').filter(Boolean))];
    if (tokens.length > 12) throw new Error('Search term has too many words (max 12)');
    const type = query.type ?? 'All';
    if (typeof type !== 'string') throw new Error('Invalid search type');
    const selected = type.toLowerCase() === 'all' ? TYPES : TYPES.filter(item => item.toLowerCase() === type.toLowerCase());
    if (!selected.length) throw new Error('Invalid search type');
    const rawLimit = query.limit ?? '10';
    if (typeof rawLimit !== 'string' && typeof rawLimit !== 'number') throw new Error('Invalid limit');
    if (!/^\d+$/.test(String(rawLimit)) || Number(rawLimit) < 1 || Number(rawLimit) > 50) throw new Error('Limit must be between 1 and 50');
    return { term, tokens, types: selected, limit: Number(rawLimit) };
};

const artistLookup = () => [
    { $lookup: { from: Artist.collection.name, localField: 'artist', foreignField: '_id', as: '_searchArtist' } },
    { $addFields: {
        _artistName: { $ifNull: [{ $arrayElemAt: ['$_searchArtist.name', 0] }, ''] },
        _artistOwner: { $arrayElemAt: ['$_searchArtist.user_id', 0] }
    } }
];

const privateValues = ['private', 'true', true];
const isOwner = userId => ({ $eq: ['$_artistOwner', userId] });

const buildPipeline = (type, options, userId) => {
    const { term, tokens, limit } = options;
    const phrase = escapeRegex(term);
    const primary = type === 'Artist' ? '$name' : type === 'User' ? '$user_name' : '$title';
    const pipeline = [];
    let secondary = [];

    if (type === 'Song' || type === 'Album') {
        pipeline.push(...artistLookup());
        secondary = ['$_artistName'];
    }
    if (type === 'Album') secondary.push('$artist_name');
    if (type === 'Song') secondary.push({ $reduce: {
        input: { $ifNull: ['$features', []] }, initialValue: '',
        in: { $concat: ['$$value', ' ', { $ifNull: ['$$this.name', ''] }] }
    } });

    pipeline.push({ $addFields: {
        _searchPrimary: asText(primary),
        _searchText: { $concat: [asText(primary), ...secondary.flatMap(field => [' ', typeof field === 'string' ? asText(field) : field])] }
    } });
    // Every word must match somewhere in the title or artist names, in any order.
    pipeline.push({ $match: { $expr: { $and: tokens.map(token => matches('$_searchText', escapeRegex(token))) } } });

    // Do not expose explicitly private releases to other users through search.
    // Existing album creation can store a checkbox as the string "true".
    if (type === 'Album') pipeline.push({ $match: { $or: [
        { privacy: { $nin: privateValues } }, { $expr: isOwner(userId) }
    ] } });
    if (type === 'Song') pipeline.push(
        { $lookup: { from: Album.collection.name, localField: '_id', foreignField: 'songs', as: '_searchAlbums' } },
        { $lookup: { from: Album.collection.name, localField: 'album', foreignField: '_id', as: '_searchLinkedAlbum' } },
        { $match: { $or: [
            { '_searchAlbums.privacy': { $nin: privateValues }, '_searchLinkedAlbum.privacy': { $nin: privateValues } },
            { $expr: isOwner(userId) }
        ] } }
    );

    // Rank before limiting, so a large artist collection cannot hide an exact song match.
    pipeline.push({ $addFields: { _score: { $switch: {
        branches: [
            { case: matches('$_searchPrimary', `^${phrase}$`), then: 400 },
            { case: matches('$_searchPrimary', `^${phrase}`), then: 300 },
            { case: matches('$_searchPrimary', phrase), then: 200 },
            { case: matches('$_searchText', phrase), then: 150 }
        ], default: 100
    } }, _popularity: { $ifNull: [type === 'Artist' ? '$artist_listeners' : type === 'Song' ? '$playback' : null, 0] } } });

    const fields = {
        Artist: { name: 1, artist_avatar: 1, is_verified: 1 },
        User: { user_name: 1, url_avatar: 1 },
        Album: { title: 1, cover: 1, artist: 1, artist_name: { $cond: [{ $ne: ['$_artistName', ''] }, '$_artistName', '$artist_name'] }, type: 1 },
        Song: { title: 1, song_cover: 1, artist: 1, artist_name: '$_artistName', duration: 1, album: 1, song_file: 1, features: 1, is_explicit: 1, type: 1, likes_count: 1 }
    };
    pipeline.push({ $sort: { _score: -1, _popularity: -1, _id: 1 } }, { $limit: limit },
        { $project: { ...fields[type], definition: { $literal: type }, _score: 1, _popularity: 1 } });
    return pipeline;
};

const formatResult = item => {
    const { _score, _popularity, name, ...result } = item;
    if (item.definition === 'Artist') return { ...result, artist_name: name, artist_is_verified: Boolean(item.is_verified) };
    if (item.definition === 'User') return { ...result, user_avatar_url: item.url_avatar };
    return result;
};

const searchCatalog = async (options, userId) => {
    if (!options.term) return [];
    const models = { Artist, Song, Album, User };
    const results = await Promise.all(options.types.map(type =>
        models[type].aggregate(buildPipeline(type, options, userId)).option({ maxTimeMS: 4000 })
    ));
    const ranked = results.flat().sort((a, b) => b._score - a._score || b._popularity - a._popularity ||
        TYPES.indexOf(a.definition) - TYPES.indexOf(b.definition) || String(a._id).localeCompare(String(b._id)))
        .slice(0, options.limit).map(formatResult);

    if (ranked.some(item => item.definition === 'Song' || item.definition === 'Album')) {
        const user = await User.findById(userId).select('library_collection').lean();
        const library = user?.library_collection
            ? await LibraryCollection.findById(user.library_collection).select('liked').lean() : null;
        const songs = new Set((library?.liked?.songs || []).map(String));
        const albums = new Set((library?.liked?.albums || []).map(String));
        for (const item of ranked) {
            if (item.definition === 'Song') item.is_liked = songs.has(String(item._id));
            if (item.definition === 'Album') item.is_liked = albums.has(String(item._id));
        }
    }
    return ranked;
};

module.exports = { parseSearch, buildPipeline, searchCatalog };
