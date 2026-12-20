/**
 * Güvenli harici komut çalıştırıcı adaptörü (child_process.spawn).
 * Komut enjeksiyonunu önlemek için her zaman shell: false ve argüman dizisi kullanır.
 */

import { spawn } from 'node:child_process';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { CommandExecutionError } from '../../domain/errors.js';
import type { ICommandRunner } from '../../domain/ports.js';
import type { CommandOptions, CommandResult } from '../../domain/types.js';

export class ChildProcessRunner implements ICommandRunner {
  constructor(private readonly defaultTimeoutMs: number = 600_000) {}

  public run(
    command: string,
    args: readonly string[],
    options: CommandOptions = {},
  ): Promise<CommandResult> {
    const startTime = Date.now();
    const timeoutMs = options.timeoutMs ?? this.defaultTimeoutMs;

    return new Promise<CommandResult>((resolve, reject) => {
      const child = spawn(command, [...args], {
        cwd: options.cwd,
        env: options.env ? { ...process.env, ...options.env } : process.env,
        shell: false,
        windowsHide: true,
        stdio: ['pipe', 'pipe', 'pipe'],
      });

      if (options.stdin !== undefined) {
        child.stdin.write(options.stdin);
      }
      child.stdin.end();

      let stdout = '';
      let stderr = '';
      let stdoutBuffer = '';
      let stderrBuffer = '';
      let timedOut = false;

      const timer = setTimeout(() => {
        timedOut = true;
        child.kill('SIGTERM');
        setTimeout(() => child.kill('SIGKILL'), 5_000).unref();
      }, timeoutMs);

      child.stdout.setEncoding('utf8');
      child.stdout.on('data', (chunk: string) => {
        stdout += chunk;
        if (options.onStdoutLine) {
          stdoutBuffer += chunk;
          const lines = stdoutBuffer.split(/\r?\n/);
          stdoutBuffer = lines.pop() ?? '';
          for (const line of lines) {
            if (line.trim().length > 0) {
              options.onStdoutLine(line);
            }
          }
        }
      });

      child.stderr.setEncoding('utf8');
      child.stderr.on('data', (chunk: string) => {
        stderr += chunk;
        if (options.onStderrLine) {
          stderrBuffer += chunk;
          const lines = stderrBuffer.split(/\r?\n/);
          stderrBuffer = lines.pop() ?? '';
          for (const line of lines) {
            if (line.trim().length > 0) {
              options.onStderrLine(line);
            }
          }
        }
      });

      child.on('error', (error) => {
        clearTimeout(timer);
        reject(
          new CommandExecutionError({
            message: `Komut başlatılamadı (${command}): ${error.message}`,
            command,
            args,
            exitCode: null,
            stdout,
            stderr,
            cause: error,
          }),
        );
      });

      child.on('close', (code) => {
        clearTimeout(timer);

        if (options.onStdoutLine && stdoutBuffer.trim().length > 0) {
          options.onStdoutLine(stdoutBuffer);
        }
        if (options.onStderrLine && stderrBuffer.trim().length > 0) {
          options.onStderrLine(stderrBuffer);
        }

        const durationMs = Date.now() - startTime;

        if (timedOut) {
          reject(
            new CommandExecutionError({
              message: `Komut zaman aşımına uğradı (${timeoutMs} ms): ${command}`,
              command,
              args,
              exitCode: code,
              stdout,
              stderr,
            }),
          );
          return;
        }

        if (code !== 0) {
          reject(
            new CommandExecutionError({
              message: `Komut hata kodu ${code ?? 'null'} ile sonlandı: ${command}`,
              command,
              args,
              exitCode: code,
              stdout,
              stderr,
            }),
          );
          return;
        }

        resolve({
          exitCode: 0,
          stdout,
          stderr,
          durationMs,
        });
      });
    });
  }

  public async runToFile(
    command: string,
    args: readonly string[],
    outputFilePath: string,
    options: CommandOptions = {},
  ): Promise<{ exitCode: number; stderr: string; durationMs: number; sizeBytes: number }> {
    const startTime = Date.now();
    const timeoutMs = options.timeoutMs ?? this.defaultTimeoutMs;
    const resolvedOutput = path.resolve(outputFilePath);
    const tempOutput = `${resolvedOutput}.tmp.${Date.now()}`;

    await fsp.mkdir(path.dirname(resolvedOutput), { recursive: true });

    const writeStream = fs.createWriteStream(tempOutput, { mode: 0o640 });

    try {
      const stderr = await new Promise<string>((resolve, reject) => {
        const child = spawn(command, [...args], {
          cwd: options.cwd,
          env: options.env ? { ...process.env, ...options.env } : process.env,
          shell: false,
          windowsHide: true,
          stdio: ['ignore', 'pipe', 'pipe'],
        });

        let stderrAcc = '';
        let timedOut = false;

        const timer = setTimeout(() => {
          timedOut = true;
          child.kill('SIGTERM');
          setTimeout(() => child.kill('SIGKILL'), 5_000).unref();
        }, timeoutMs);

        child.stdout.pipe(writeStream);

        child.stderr.setEncoding('utf8');
        child.stderr.on('data', (chunk: string) => {
          stderrAcc += chunk;
          if (options.onStderrLine) {
            for (const line of chunk.split(/\r?\n/)) {
              if (line.trim().length > 0) {
                options.onStderrLine(line);
              }
            }
          }
        });

        writeStream.on('error', (streamErr) => {
          clearTimeout(timer);
          child.kill('SIGTERM');
          reject(
            new CommandExecutionError({
              message: `Çıktı dosyasına yazma hatası (${resolvedOutput}): ${streamErr.message}`,
              command,
              args,
              exitCode: null,
              stdout: '',
              stderr: stderrAcc,
              cause: streamErr,
            }),
          );
        });

        child.on('error', (err) => {
          clearTimeout(timer);
          writeStream.destroy();
          reject(
            new CommandExecutionError({
              message: `Komut başlatılamadı (${command}): ${err.message}`,
              command,
              args,
              exitCode: null,
              stdout: '',
              stderr: stderrAcc,
              cause: err,
            }),
          );
        });

        child.on('close', (code) => {
          clearTimeout(timer);
          writeStream.end(() => {
            if (timedOut) {
              reject(
                new CommandExecutionError({
                  message: `Komut zaman aşımına uğradı (${timeoutMs} ms): ${command}`,
                  command,
                  args,
                  exitCode: code,
                  stdout: '',
                  stderr: stderrAcc,
                }),
              );
              return;
            }
            if (code !== 0) {
              reject(
                new CommandExecutionError({
                  message: `Komut hata kodu ${code ?? 'null'} ile sonlandı: ${command}`,
                  command,
                  args,
                  exitCode: code,
                  stdout: '',
                  stderr: stderrAcc,
                }),
              );
              return;
            }
            resolve(stderrAcc);
          });
        });
      });

      const stats = await fsp.stat(tempOutput);
      await fsp.rename(tempOutput, resolvedOutput);

      return {
        exitCode: 0,
        stderr,
        durationMs: Date.now() - startTime,
        sizeBytes: stats.size,
      };
    } catch (error) {
      await fsp.rm(tempOutput, { force: true }).catch(() => undefined);
      throw error;
    }
  }
}
