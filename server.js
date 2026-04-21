const { createServer } = require('http');
const next = require('next');
const { Server } = require('socket.io');

const dev = process.env.NODE_ENV !== 'production';
const hostname = 'localhost';
const port = 3000;

// Initialize the Next.js app
const app = next({ dev, hostname, port });
const handler = app.getRequestHandler();

app.prepare().then(() => {
    const httpServer = createServer(handler);

    // Initialize Socket.IO
    const io = new Server(httpServer);

    io.on('connection', (socket) => {
        console.log('A user connected:', socket.id);

        socket.on('chat message', (data) => {
            // Broadcast the message object EXACTLY as the client sent it
            io.emit('chat message', {
                id: data.id,
                user: data.user,
                text: data.text,
                image: data.image,
                timestamp: data.timestamp,
                originalSize: data.originalSize,
                compressedSize: data.compressedSize,
                compressionRatio: data.compressionRatio
            });
        });

        socket.on('disconnect', () => {
            console.log('User disconnected:', socket.id);
        });
    });

    httpServer
        .once('error', (err) => {
            console.error(err);
            process.exit(1);
        })
        .listen(port, () => {
            console.log(`> Ready on http://${hostname}:${port}`);
        });
});