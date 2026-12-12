const net = require('node:net');
const dgram = require('node:dgram');
const blocked = () => { throw new Error('R51_REAL_NETWORK_BLOCKED'); };
net.Socket.prototype.connect = blocked;
dgram.Socket.prototype.send = blocked;
