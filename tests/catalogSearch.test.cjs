const assert = require('node:assert/strict');
const { test } = require('node:test');
const Module = require('node:module');

// Model doubles: run the service and inspect generated pipelines without a live database.
const data = {
    Artist: [{ _id: 'a1', definition: 'Artist', name: 'The Weeknd', _score: 200, _popularity: 10 }],
    Song: [{ _id: 's1', definition: 'Song', title: 'Starboy', _score: 400, _popularity: 0 },
        { _id: 's2', definition: 'Song', title: 'Other', _score: 100, _popularity: 0 }],
    Album: [{ _id: 'al1', definition: 'Album', title: 'Starboy', _score: 400, _popularity: 0 }],
    User: [{ _id: 'u1', definition: 'User', user_name: 'StarboyFan', url_avatar: 'avatar', _score: 300, _popularity: 0 }]
};
const pipelines = {};
const models = Object.fromEntries(Object.keys(data).map(type => [type.toLowerCase(), {
    collection: { name: `${type.toLowerCase()}sData` },
    aggregate(pipeline) { pipelines[type] = pipeline; return { option: async opts => { assert.equal(opts.maxTimeMS, 4000); return data[type]; } }; },
    findById() { return { select() { return { lean: async () => ({ library_collection: 'l1' }) }; } }; }
}]));
models.libraryCollection = { findById() { return { select() { return { lean: async () => ({ liked: { songs: ['s1'], albums: [] } }) }; } }; } };
const originalLoad = Module._load;
Module._load = function(request, parent, isMain) {
    const match = request.match(/^\.\.\/models\/(\w+)\.model$/);
    if (match && models[match[1]]) return models[match[1]];
    return originalLoad.apply(this, arguments);
};
const { parseSearch, buildPipeline, searchCatalog } = require('../services/catalogSearch');
Module._load = originalLoad;

test('validates and normalizes query parameters', () => {
    assert.deepEqual(parseSearch({ q: '  The   Weeknd ', type: 'song', limit: '5' }), { term: 'The Weeknd', tokens: ['The', 'Weeknd'], types: ['Song'], limit: 5 });
    assert.equal(parseSearch({}, { id: 'test' }).term, 'test');
    for (const query of [{ q: [] }, { q: 'a'.repeat(101) }, { type: 'Unknown' }, { limit: '51' }, { limit: {} }]) assert.throws(() => parseSearch(query));
});
test('empty query returns no results', async () => assert.deepEqual(await searchCatalog(parseSearch({ q: '  ' }), 'owner'), []));
test('literal regex, multiple words, artist join, and ranking before limit', () => {
    const pipeline = buildPipeline('Song', parseSearch({ q: 'AC/DC (Live)+', limit: '5' }), 'owner');
    const tokenMatch = pipeline.find(stage => stage.$match?.$expr?.$and);
    assert.deepEqual(tokenMatch.$match.$expr.$and.map(item => item.$regexMatch.regex), ['AC/DC', '\\(Live\\)\\+']);
    assert.equal(pipeline[0].$lookup.foreignField, '_id');
    assert.ok(pipeline.find(stage => stage.$lookup?.foreignField === 'songs'));
    assert.ok(pipeline.findIndex(stage => stage.$sort) < pipeline.findIndex(stage => stage.$limit));
    assert.equal(pipeline.find(stage => stage.$limit).$limit, 5);
});
test('global ranking, public response and personalized likes', async () => {
    const results = await searchCatalog(parseSearch({ q: 'Starboy', limit: '5' }), 'owner');
    assert.deepEqual(results.map(item => item._id), ['s1', 'al1', 'u1', 'a1', 's2']);
    assert.equal(results[0].is_liked, true);
    assert.equal(results[1].is_liked, false);
    assert.equal(results[2].user_avatar_url, 'avatar');
    assert.equal(results[3].artist_name, 'The Weeknd');
    assert.equal(results[4].is_liked, false);
    assert.ok(results.every(item => !('_score' in item)));
});
test('type filter and global limit', async () => {
    assert.deepEqual((await searchCatalog(parseSearch({ q: 'Starboy', type: 'Album', limit: '1' }), 'owner')).map(item => item.definition), ['Album']);
    assert.equal((await searchCatalog(parseSearch({ q: 'Starboy', limit: '1' }), 'owner')).length, 1);
});
