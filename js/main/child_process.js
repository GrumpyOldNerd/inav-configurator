import { spawn, spawnSync } from 'node:child_process'
import path from 'node:path'

const child_process = {
    _processes: [],

    start: function (command, args, opts, window) {        
        var process;
        try {
            process = spawn(command, args, opts);
        } catch (err) {
            console.log(err);
            return -1;
        }
        
        this._processes.push(process);
        
        process.stdout.on('data', (data) => {
            if (!window.isDestroyed()) {
                window.webContents.send('onChildProcessStdout', data.toString());
            }
        });

        process.stderr.on('data', (data) => {
            if (!window.isDestroyed()) {
                window.webContents.send('onChildProcessStderr', data.toString());
            }
        });

        process.on('error', (error) => {
            if (!window.isDestroyed()) {
                window.webContents.send('onChildProcessError', error);
            }
        });
    },

    stop: function() {
        for (const child of this._processes) {
            if (child) {
                try {
                    if (process.platform === 'win32' && child.exitCode === null) {
                        // After a reboot SITL runs on as a child of the process started here
                        const taskkill = path.join(process.env.SYSTEMROOT || 'C:\\Windows', 'System32', 'taskkill.exe');
                        spawnSync(taskkill, ['/pid', String(child.pid), '/t', '/f'], { windowsHide: true, timeout: 5000 });
                    }
                    child.kill();
                } catch (err) {
                    console.log(err);
                }
            }
        }
        this._processes = [];
    }
};

export default child_process;