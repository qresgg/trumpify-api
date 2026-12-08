const { test } = require('node:test');
const assert = require('node:assert/strict');

const {
    isValidEmail,
    isValidPassword,
    isValidUserName
} = require('../utils/validation');

test('Valid email', () => {
    assert.equal(isValidEmail('user@gmail.com'), true);
});

test('Invalid email', () => {
    assert.equal(isValidEmail('usergmail.com'), false);
});

test('Valid password', () => {
    assert.equal(isValidPassword('Music123!'), true);
});

test('Invalid password', () => {
    assert.equal(isValidPassword('123'), false);
});

test('Valid username', () => {
    assert.equal(isValidUserName('Vitalii123'), true);
});

test('Invalid username', () => {
    assert.equal(isValidUserName('123'), false);
});