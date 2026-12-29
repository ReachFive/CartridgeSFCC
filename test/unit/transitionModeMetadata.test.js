'use strict';

/* eslint-env mocha */
var fs = require('fs');
var path = require('path');
var chai = require('chai');

var expect = chai.expect;

var ROOT = path.join(__dirname, '../..');

/**
 * Reads a file of the repository.
 * @param {string} file Path from the root of the repository
 * @returns {string} The content
 */
function read(file) {
    return fs.readFileSync(path.join(ROOT, file), 'utf8');
}

/**
 * Returns the XML element of services.xml whose id attribute has the given value.
 * @param {string} xml Content of services.xml
 * @param {string} tag Element name
 * @param {string} id Value of its id attribute
 * @returns {string|null} The element, or null
 */
function element(xml, tag, id) {
    var match = new RegExp('<' + tag + ' ' + tag + '-id="' + id.replace(/\./g, '\\.') + '">[\\s\\S]*?</' + tag + '>').exec(xml);
    return match ? match[0] : null;
}

describe('Transition mode metadata', function () {
    var services = read('Metadata/site_template/services.xml');

    it('should declare the reachfive.users.post service, used to create the profiles, on POST /api/v2/users', function () {
        var service = element(services, 'service', 'reachfive.users.post');
        var credential = element(services, 'service-credential', 'reachfive.users.post.credentials');

        expect(service).to.not.equal(null);
        expect(service).to.contain('<credential-id>reachfive.users.post.credentials</credential-id>');
        expect(credential).to.contain('<url>https://{reach5Domain}/api/v2/users</url>');
    });

    it('should keep the signup service, used outside Transition mode', function () {
        var credential = element(services, 'service-credential', 'reachfive.signup.post.credentials');

        expect(element(services, 'service', 'reachfive.signup.post')).to.not.equal(null);
        expect(credential).to.contain('<url>https://{reach5Domain}/identity/v1/signup</url>');
    });

    it('should hold the error message shown when Purse Identity refuses the login (SFRA)', function () {
        var properties = read('cartridges/int_reachfive_sfra/cartridge/templates/resources/reachfive.properties');

        expect(properties).to.match(/^reachfive\.login\.refused=\S/m);
    });
});
