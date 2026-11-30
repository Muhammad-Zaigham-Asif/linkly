'use strict';

const { randomInt } = require('node:crypto');

const ALPHABET = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';
const CODE_PATTERN = /^[A-Za-z0-9]{4,16}$/;

/** Cryptographically random base62 short code. */
function generateCode(length = 7) {
  let code = '';
  for (let i = 0; i < length; i += 1) {
    code += ALPHABET[randomInt(ALPHABET.length)];
  }
  return code;
}

function isValidCode(code) {
  return typeof code === 'string' && CODE_PATTERN.test(code);
}

module.exports = { generateCode, isValidCode, ALPHABET };
