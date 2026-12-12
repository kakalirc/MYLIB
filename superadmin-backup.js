/* MY LIB Superadmin full backup and recovery.
 * Uses existing Supabase client/session only; no paid services or new credentials.
 * Database restore is a single transactional RPC. Storage is staged, then finalized
 * after the database commit because Supabase Storage is outside PostgreSQL transactions.
 */
(function () {
  const STAGING_ROOT = '__mylib_restore_staging';
  const MAX_PAGE = 500;
  const RESTORE_PAGE = 50;

  function setStatus(message, isError) {
    const el = document.getElementById('fullBackupStatus');
    if (el) {
      el.textContent = message;
      el.style.color = isError ? 'var(--brick)' : 'var(--forest)';
    }
  }

  function assertSuperadmin() {
    if (typeof sb === 'undefined' || !sb) throw new Error('The database connection is not ready.');
    if (typeof isCurrentUserSuperuserAdmin !== 'function' || !isCurrentUserSuperuserAdmin()) {
      throw new Error('Only a Superadmin can use full backup and restore.');
    }
    if (typeof dangerZoneUnlocked !== 'undefined' && !dangerZoneUnlocked) {
      throw new Error('Unlock the Superadmin Danger Zone first.');
    }
  }

  async function sha256Hex(bytes) {
    if (!crypto.subtle) throw new Error('Secure browser cryptography is required for Storage integrity checks.');
    const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
    return Array.from(digest, b => b.toString(16).padStart(2, '0')).join('');
  }

  function bytesToBase64(bytes) {
    let binary = '';
    const chunk = 0x8000;
    for (let i = 0; i < bytes.length; i += chunk) {
      binary += String.fromCharCode.apply(null, bytes.subarray(i, Math.min(i + chunk, bytes.length)));
    }
    return btoa(binary);
  }

  function base64ToBytes(value) {
    const binary = atob(value);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
    return bytes;
  }

  async function listStorageInventory(bucketName, prefix, result) {
    let offset = 0;
    while (true) {
      const { data, error } = await sb.storage.from(bucketName).list(prefix, {
        limit: 1000, offset, sortBy: { column: 'name', order: 'asc' }
      });
      if (error) throw new Error('Could not list Storage bucket "' + bucketName + '": ' + error.message);
      const entries = data || [];
      for (const entry of entries) {
        const path = prefix ? prefix + '/' + entry.name : entry.name;
        const isFolder = entry.id == null && entry.metadata == null;
        if (isFolder) {
          if (path !== STAGING_ROOT && !path.startsWith(STAGING_ROOT + '/')) {
            await listStorageInventory(bucketName, path, result);
          }
          continue;
        }
        if (path === STAGING_ROOT || path.startsWith(STAGING_ROOT + '/')) continue;
        result.push({
          bucket: bucketName,
          path,
          content_type: (entry.metadata && entry.metadata.mimetype) || 'application/octet-stream',
          size: entry.metadata && (entry.metadata.size != null ? Number(entry.metadata.size) : (entry.metadata.contentLength != null ? Number(entry.metadata.contentLength) : NaN)),
          last_modified: entry.updated_at || entry.created_at || null,
          created_at: entry.created_at || null,
          owner_id: entry.owner || entry.owner_id || null,
          etag: entry.metadata && entry.metadata.eTag || null,
          cache_control: entry.metadata && entry.metadata.cacheControl || null,
          user_metadata: entry.user_metadata || (entry.metadata && entry.metadata.userMetadata) || null,
          storage_metadata: entry.metadata || null
        });
      }
      if (entries.length < 1000) break;
      offset += entries.length;
    }
  }

  async function buildStreamingBackupBlob(base, buckets, inventory) {
    const tableManifest = base.database.manifest.tables;
    const bucketManifest = (buckets || []).map(bucket => {
      const files = inventory.filter(o => o.bucket === bucket.name);
      return {
        name: bucket.name, id: bucket.id, public: !!bucket.public,
        file_size_limit: bucket.file_size_limit || null,
        allowed_mime_types: bucket.allowed_mime_types || null,
        object_count: files.length,
        object_bytes: files.reduce((sum, o) => sum + Number(o.size || 0), 0)
      };
    });
    const totalBytes = inventory.reduce((sum, o) => sum + Number(o.size || 0), 0);
    const integrity = {
      database_table_count: tableManifest.length,
      database_row_count: base.database.tables ? Object.values(base.database.tables).reduce((sum, rows) => sum + rows.length, 0) : 0,
      storage_bucket_count: bucketManifest.length,
      storage_object_count: inventory.length,
      storage_bytes: totalBytes
    };
    if (typeof CompressionStream === 'undefined' && totalBytes > 25 * 1024 * 1024) {
      throw new Error('This browser lacks gzip streaming support. Use current Chrome or Edge to back up Storage files larger than 25 MB.');
    }

    const topPrefix = JSON.stringify({
      format: base.format, version: base.version, created_at: base.created_at, application: base.application
    }).slice(0, -1);
    const dbPrefix = JSON.stringify({
      format: base.database.format,
      version: base.database.version,
      manifest: base.database.manifest,
      consistency: base.database.consistency
    }).slice(0, -1) + ',"tables":{';
    const storagePrefix = '}},"storage":{"buckets":' + JSON.stringify(bucketManifest) + ',"objects":[';
    const suffix = ']},"integrity":' + JSON.stringify(integrity) + ',"exclusions":' + JSON.stringify(base.exclusions) + '}';
    const encoder = new TextEncoder();

    let started = false;
    let tableIndex = 0;
    let rowIndex = 0;
    let tableStarted = false;
    let storageStarted = false;
    let storageIndex = 0;
    let ended = false;

    const stream = new ReadableStream({
      async pull(controller) {
        try {
          if (!started) {
            started = true;
            controller.enqueue(encoder.encode(topPrefix + ',"database":' + dbPrefix));
            return;
          }
          if (tableIndex < tableManifest.length) {
            const table = tableManifest[tableIndex];
            const rows = base.database.tables[table.table] || [];
            if (!tableStarted) {
              tableStarted = true;
              controller.enqueue(encoder.encode((tableIndex ? ',' : '') + JSON.stringify(table.table) + ':['));
              return;
            }
            if (rowIndex < rows.length) {
              const row = JSON.stringify(rows[rowIndex]);
              controller.enqueue(encoder.encode((rowIndex ? ',' : '') + row));
              rowIndex++;
              return;
            }
            controller.enqueue(encoder.encode(']'));
            tableIndex++;
            rowIndex = 0;
            tableStarted = false;
            return;
          }
          if (!storageStarted) {
            storageStarted = true;
            controller.enqueue(encoder.encode(storagePrefix));
            return;
          }
          if (storageIndex < inventory.length) {
            const item = inventory[storageIndex];
            setStatus('Downloading Storage file ' + (storageIndex + 1) + '/' + inventory.length + ': ' + item.bucket + '/' + item.path);
            const { data: blob, error } = await sb.storage.from(item.bucket).download(item.path);
            if (error) throw new Error('Could not download Storage object ' + item.bucket + '/' + item.path + ': ' + error.message);
            const bytes = new Uint8Array(await blob.arrayBuffer());
            if (item.size !== bytes.byteLength) throw new Error('Storage object size changed during backup: ' + item.bucket + '/' + item.path);
            const object = {
              ...item,
              content_type: blob.type || item.content_type || 'application/octet-stream',
              size: bytes.byteLength,
              sha256: await sha256Hex(bytes),
              base64: bytesToBase64(bytes)
            };
            controller.enqueue(encoder.encode((storageIndex ? ',' : '') + JSON.stringify(object)));
            storageIndex++;
            return;
          }
          if (!ended) {
            ended = true;
            controller.enqueue(encoder.encode(suffix));
            controller.close();
          }
        } catch (error) {
          controller.error(error);
        }
      }
    });

    if (typeof CompressionStream !== 'undefined') {
      const compressed = stream.pipeThrough(new CompressionStream('gzip'));
      return { blob: await new Response(compressed).blob(), extension: 'json.gz' };
    }
    return { blob: await new Response(stream).blob(), extension: 'json' };
  }

  async function compressBackup(text) {
    const blob = new Blob([text], { type: 'application/json' });
    if (typeof CompressionStream === 'undefined') return { blob, extension: 'json' };
    const zipped = blob.stream().pipeThrough(new CompressionStream('gzip'));
    return { blob: await new Response(zipped).blob(), extension: 'json.gz' };
  }

  async function decompressBackup(file) {
    if (file.name.toLowerCase().endsWith('.gz')) {
      if (typeof DecompressionStream === 'undefined') throw new Error('This browser cannot open gzip backups. Use a current Chrome or Edge browser.');
      const stream = file.stream().pipeThrough(new DecompressionStream('gzip'));
      return await new Response(stream).text();
    }
    return await file.text();
  }


  // Excel is an analysis export, not a restore package. Keep the server-side
  // snapshot and credential-redaction rules identical to the full backup.
  const EXCEL_MAX_ROWS = 1048576;
  const EXCEL_MAX_CELL = 32000;
  let snapshotOperation = null;

  function setExcelStatus(message, isError) {
    const el = document.getElementById('completeExcelExportStatus');
    if (el) {
      el.textContent = message;
      el.style.color = isError ? 'var(--brick)' : 'var(--forest)';
    }
  }

  function allocateExcelSheetName(preferred, used) {
    const base = String(preferred).replace(/[:\\/?*\[\]]/g, '_').replace(/^'+|'+$/g, '') || 'Table';
    let name = base.slice(0, 31), n = 2;
    while (used.has(name.toLowerCase())) {
      const suffix = '~' + n++;
      name = base.slice(0, 31 - suffix.length) + suffix;
    }
    used.add(name.toLowerCase());
    return name;
  }

  function excelCell(value, context, appendLongValue) {
    if (value === null) return null;
    if (typeof value === 'number') {
      if (!Number.isFinite(value) || (Number.isInteger(value) && !Number.isSafeInteger(value))) {
        throw new Error('Numeric value exceeds safe browser precision at ' + context.table + '.' + context.column + '. Export stopped rather than rounding it.');
      }
      // Excel numbers retain at most 15 significant digits.
      const significant = String(value).split(/[eE]/)[0].replace(/[^0-9]/g, '').replace(/^0+|0+$/g, '');
      return significant.length > 15 ? String(value) : value;
    }
    if (typeof value === 'boolean') return value;
    const str = typeof value === 'string' ? value : JSON.stringify(value);
    if (typeof str !== 'string') throw new Error('Invalid value in ' + context.table + '.' + context.column);
    // SheetJS writes strings as literal cells, never as executable formulas.
    if (str.length <= EXCEL_MAX_CELL) return str;
    return appendLongValue(context, str);
  }

  window.createCompleteExcelExport = async function () {
    if (snapshotOperation) {
      setExcelStatus('A database export is already running in this tab. Please wait.', true);
      return;
    }
    snapshotOperation = 'excel';
    let jobId = null;
    const initialButton = document.getElementById('completeExcelExportButton');
    if (initialButton) initialButton.disabled = true;
    try {
      assertSuperadmin();
      if (typeof XLSX === 'undefined' || !XLSX.utils) throw new Error('The Excel library is not ready. Refresh the application and try again.');
      setExcelStatus('Creating a consistent database snapshot…');
      const { data: snapshot, error: startError } = await sb.rpc('superadmin_backup_start');
      if (startError) throw new Error('Could not start complete Excel export: ' + startError.message);
      jobId = snapshot && snapshot.job_id;
      const manifest = snapshot && snapshot.manifest;
      if (!jobId || !manifest || manifest.format !== 'MYLIB_FULL_BACKUP' || manifest.schema !== 'public' ||
          !Array.isArray(manifest.tables) || !manifest.tables.length) {
        throw new Error('The database returned an invalid export manifest.');
      }
      const wb = XLSX.utils.book_new();
      const indexName = '__MYLIB_Export_Index';
      const readmeName = '__MYLIB_Readme';
      const longBase = '__MYLIB_Long_Values';
      const used = new Set([indexName.toLowerCase(), readmeName.toLowerCase(), longBase.toLowerCase(), 'history']);
      const names = new Set();
      const indexRows = [['Database table', 'Worksheet', 'Part', 'First snapshot row', 'Rows exported', 'Table total rows', 'Included columns', 'Excluded columns', 'Primary key']];
      // Reserve natural names before allocating overflow sheets, keeping shorter
      // table names intact even if another table has a long matching prefix.
      const sortedTables = manifest.tables.slice().sort((a, b) => a.table.length - b.table.length);
      const tableNames = new Map();
      for (const t of sortedTables) {
        if (!t || typeof t.table !== 'string' || !t.table || names.has(t.table) ||
            !Array.isArray(t.columns) || !t.columns.length || t.columns.length > 16384 ||
            new Set(t.columns).size !== t.columns.length ||
            t.columns.some(c => typeof c !== 'string' || !c) ||
            !Number.isSafeInteger(Number(t.row_count)) || Number(t.row_count) < 0) {
          throw new Error('Invalid table metadata returned by the database.');
        }
        names.add(t.table);
        tableNames.set(t.table, allocateExcelSheetName(t.table, used));
      }
      let longSheet = null, longRows = 0, longPart = 0, longValues = 0, longChunks = 0;
      const longHeader = ['Value ID', 'Database table', 'Snapshot row', 'Column', 'Chunk number', 'Text chunk'];
      function appendLongValue(context, str) {
        const valueId = 'LV-' + (++longValues);
        let position = 0, chunkNo = 0;
        while (position < str.length) {
          let end = Math.min(position + EXCEL_MAX_CELL, str.length);
          // Never break a Unicode surrogate pair across Excel cells.
          if (end < str.length && /[\uD800-\uDBFF]/.test(str[end - 1])) end--;
          if (!longSheet || longRows >= EXCEL_MAX_ROWS - 1) {
            const name = ++longPart === 1 ? longBase : allocateExcelSheetName(longBase + '_' + longPart, used);
            longSheet = XLSX.utils.aoa_to_sheet([longHeader]);
            XLSX.utils.book_append_sheet(wb, longSheet, name);
            longRows = 0;
          }
          XLSX.utils.sheet_add_aoa(longSheet, [[valueId, context.table, context.row, context.column, ++chunkNo, str.slice(position, end)]], { origin: -1 });
          longRows++;
          longChunks++;
          position = end;
        }
        return '[Long value: ' + valueId + ']';
      }

      let totalRows = 0;
      for (let i = 0; i < manifest.tables.length; i++) {
        const table = manifest.tables[i];
        const expected = Number(table.row_count);
        let received = 0, part = 0, partRows = 0, partName = '', sheet = null;
        function finishPart() {
          if (!sheet) return;
          // Include rows consisting only of SQL NULLs in the worksheet range.
          sheet['!ref'] = XLSX.utils.encode_range({ s: { r: 0, c: 0 }, e: { r: partRows, c: table.columns.length - 1 } });
          indexRows.push([table.table, partName, part, received - partRows + 1, partRows, expected,
            table.columns.join(', '), (table.excluded_columns || []).join(', '), (table.primary_key || []).join(', ')]);
        }
        function beginPart() {
          finishPart();
          part++;
          partRows = 0;
          partName = part === 1 ? tableNames.get(table.table) : allocateExcelSheetName(table.table + '_part' + part, used);
          sheet = XLSX.utils.aoa_to_sheet([table.columns]);
          XLSX.utils.book_append_sheet(wb, sheet, partName);
        }
        // Even empty tables have a worksheet with all permissible headers.
        beginPart();
        for (let offset = 0; offset < expected; offset += MAX_PAGE) {
          setExcelStatus('Exporting table ' + (i + 1) + '/' + manifest.tables.length + ': ' + table.table + ' (' + received + '/' + expected + ' rows)…');
          const { data: page, error } = await sb.rpc('superadmin_backup_snapshot_page', {
            p_job_id: jobId, p_table: table.table, p_limit: MAX_PAGE, p_offset: offset
          });
          if (error) throw new Error('Excel export failed for ' + table.table + ': ' + error.message);
          if (!page || page.table !== table.table || Number(page.offset) !== offset ||
              !Array.isArray(page.rows) || Number(page.total) !== expected ||
              page.rows.length !== Math.min(MAX_PAGE, expected - offset)) {
            throw new Error('Incomplete or mismatched snapshot page for ' + table.table + '. No partial Excel export was downloaded.');
          }
          for (const row of page.rows) {
            if (partRows >= EXCEL_MAX_ROWS - 1) beginPart();
            if (!row || typeof row !== 'object' || Array.isArray(row) ||
                table.columns.some(c => !Object.prototype.hasOwnProperty.call(row, c))) {
              throw new Error('Snapshot row is missing required columns in ' + table.table + '.');
            }
            const cells = table.columns.map(column => excelCell(row[column],
              { table: table.table, row: received + 1, column }, appendLongValue));
            XLSX.utils.sheet_add_aoa(sheet, [cells], { origin: { r: partRows + 1, c: 0 } });
            partRows++;
            received++;
          }
        }
        finishPart();
        if (received !== expected) throw new Error('Incomplete export for ' + table.table + '.');
        totalRows += received;
        setExcelStatus('Exported table ' + (i + 1) + '/' + manifest.tables.length + ': ' + table.table + ' (' + received + ' rows).');
      }
      setExcelStatus('Database export verified. Releasing the temporary snapshot…');
      const { data: finished, error: finishError } = await sb.rpc('superadmin_backup_finish', { p_job_id: jobId });
      if (finishError || finished !== true) throw new Error('Could not confirm temporary snapshot cleanup. Please retry.');
      jobId = null;
      const readme = [
        ['Item', 'Details'],
        ['Export', 'MY LIB complete public database Excel export'],
        ['Snapshot timestamp (UTC)', manifest.generated_at || 'Not supplied'],
        ['Public tables', manifest.tables.length],
        ['Database rows', totalRows],
        ['Consistency', snapshot.consistency || 'Single database snapshot'],
        ['Worksheet names', 'Use the Export Index to match worksheet names to exact database table names. Excel limits names to 31 characters.'],
        ['Sensitive fields', 'Credential, secret and token fields (including nested JSON keys) are redacted by the database. See Excluded columns in the Export Index.'],
        ['Storage and Auth', 'Actual Storage files and Supabase Auth passwords are not included. Use Full Database & Storage Backup for file backup; Excel is for analysis and Access, not restore.'],
        ['Data representation', 'Database UUIDs, dates and timestamps are text; JSON and arrays are serialized JSON text; SQL NULL is blank; other numbers and booleans are native Excel values where safe.'],
        ['Access import', 'Import a data worksheet using its header row. Specify suitable field types (Long Text for JSON/large text, Text for UUIDs/identifiers) and use the Export Index to identify source tables.'],
        ['Long values', 'Values longer than 32,000 characters are represented by a Long value ID and preserved in ordered chunks on the Long Values worksheet(s). Concatenate chunks by Value ID and Chunk number to reconstruct the original text.'],
        ['Long values count', longValues],
        ['Long value chunks', longChunks],
        ['Confidentiality', 'Contains private student, teacher and business data. Store securely and restrict access.']
      ];
      XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(indexRows), indexName);
      XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(readme), readmeName);
      wb.SheetNames = [readmeName, indexName, ...wb.SheetNames.filter(n => n !== readmeName && n !== indexName)];
      setExcelStatus('Preparing Excel workbook: ' + manifest.tables.length + ' tables and ' + totalRows.toLocaleString() + ' rows…');
      const filename = 'MYLIB-complete-database-export-' + new Date().toISOString().replace(/[:.]/g, '-') + '.xlsx';
      XLSX.writeFile(wb, filename, { compression: true });
      setExcelStatus('Excel export verified: ' + manifest.tables.length + ' tables, ' + totalRows.toLocaleString() +
        ' rows. Download requested: ' + filename + '. Check browser Downloads (Ctrl+J).');
    } catch (error) {
      console.error('MY LIB complete Excel export failed:', error);
      setExcelStatus(error.message || String(error), true);
    } finally {
      if (jobId) {
        try { await sb.rpc('superadmin_backup_finish', { p_job_id: jobId }); }
        catch (error) { console.warn('Could not release Excel export snapshot; it will expire automatically:', error); }
      }
      snapshotOperation = null;
      const button = document.getElementById('completeExcelExportButton');
      if (button) button.disabled = false;
    }
  };

  window.createFullBackup = async function () {
    if (snapshotOperation) {
      setStatus('A database export is already running in this tab. Please wait.', true);
      return;
    }
    snapshotOperation = 'backup';
    let backupJobId = null;
    try {
      assertSuperadmin();
      setStatus('Creating a consistent database snapshot. Ordinary application writes can continue…');
      const { data: snapshot, error: manifestError } = await sb.rpc('superadmin_backup_start');
      if (manifestError) throw new Error('Could not start the consistent database backup. ' + manifestError.message);
      backupJobId = snapshot && snapshot.job_id;
      const manifest = snapshot && snapshot.manifest;
      if (!backupJobId || !manifest || manifest.format !== 'MYLIB_FULL_BACKUP' || !Array.isArray(manifest.tables)) {
        throw new Error('The database returned an invalid backup manifest.');
      }

      const tables = {};
      let totalRows = 0;
      for (let i = 0; i < manifest.tables.length; i++) {
        const table = manifest.tables[i];
        const expected = Number(table.row_count || 0);
        const rows = [];
        setStatus('Exporting database table ' + (i + 1) + '/' + manifest.tables.length + ': ' + table.table + ' (' + rows.length + '/' + expected + ')…');
        for (let offset = 0; offset < expected || (expected === 0 && offset === 0); offset += MAX_PAGE) {
          const { data: page, error } = await sb.rpc('superadmin_backup_snapshot_page', {
            p_job_id: backupJobId, p_table: table.table, p_limit: MAX_PAGE, p_offset: offset
          });
          if (error) throw new Error('Database export failed for ' + table.table + ': ' + error.message);
          if (!page || !Array.isArray(page.rows)) throw new Error('Invalid page returned for ' + table.table + '.');
          if (Number(page.total) !== expected) throw new Error('Table ' + table.table + ' changed during backup. Restart the backup so its manifest and rows match.');
          rows.push(...page.rows);
          if (page.rows.length < MAX_PAGE) break;
        }
        if (rows.length !== expected) throw new Error('Incomplete database export for ' + table.table + ': expected ' + expected + ', received ' + rows.length + '.');
        tables[table.table] = rows;
        totalRows += rows.length;
      }

      setStatus('Database snapshot exported. Releasing temporary snapshot storage…');
      const { data: finished, error: finishError } = await sb.rpc('superadmin_backup_finish', { p_job_id: backupJobId });
      if (finishError || finished !== true) throw new Error('Database snapshot was exported but temporary snapshot cleanup could not be confirmed' + (finishError ? ': ' + finishError.message : '.'));
      backupJobId = null;

      setStatus('Inventorying Supabase Storage buckets…');
      const { data: buckets, error: bucketsError } = await sb.storage.listBuckets();
      if (bucketsError) throw new Error('Could not inventory Storage buckets: ' + bucketsError.message);
      const storageInventory = [];
      for (let i = 0; i < (buckets || []).length; i++) {
        const bucket = buckets[i];
        setStatus('Inventorying Storage bucket ' + (i + 1) + '/' + buckets.length + ': ' + bucket.name);
        await listStorageInventory(bucket.name, '', storageInventory);
      }
      if (storageInventory.some(o => !Number.isFinite(o.size) || o.size < 0)) {
        throw new Error('Storage returned a file without a reliable size. Backup stopped rather than creating an unverifiable package.');
      }

      const backupBase = {
        format: 'MYLIB_COMPLETE_BACKUP_PACKAGE',
        version: 1,
        created_at: new Date().toISOString(),
        application: 'MY LIB',
        database: { format: manifest.format, version: manifest.version, manifest, tables, consistency: snapshot.consistency || 'snapshot' },
        exclusions: {
          sensitive_columns: manifest.tables.filter(t => (t.excluded_columns || []).length).map(t => ({ table: t.table, columns: t.excluded_columns })),
          auth_credentials: 'Supabase Auth passwords and password hashes are never exported. Restore requires the corresponding Auth users to exist already.'
        }
      };

      setStatus('Streaming ' + totalRows.toLocaleString() + ' database rows and ' + storageInventory.length.toLocaleString() + ' Storage files into the backup…');
      const packed = await buildStreamingBackupBlob(backupBase, buckets || [], storageInventory);
      const url = URL.createObjectURL(packed.blob);
      const a = document.createElement('a');
      const stamp = new Date().toISOString().replace(/[:.]/g, '-');
      a.href = url;
      a.download = 'MYLIB-full-backup-' + stamp + '.' + packed.extension;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 60000);
      setStatus('Backup downloaded and verified: ' + manifest.tables.length + ' tables, ' + totalRows.toLocaleString() + ' rows, ' + (buckets || []).length + ' buckets and ' + storageInventory.length.toLocaleString() + ' files. Sensitive credentials were excluded.');
    } catch (error) {
      console.error('MY LIB full backup failed:', error);
      setStatus(error.message || String(error), true);
    } finally {
      if (backupJobId) {
        try { await sb.rpc('superadmin_backup_finish', { p_job_id: backupJobId }); }
        catch (cleanupError) { console.warn('Could not release backup snapshot; it will expire automatically:', cleanupError); }
      }
      snapshotOperation = null;
    }
  };

  async function ensureBuckets(backupBuckets, createdBuckets) {
    const { data: current, error } = await sb.storage.listBuckets();
    if (error) throw new Error('Could not inspect destination Storage buckets: ' + error.message);
    const currentNames = new Set((current || []).map(b => b.name));
    for (const bucket of backupBuckets || []) {
      if (!/^[a-zA-Z0-9._-]{1,100}$/.test(bucket.name || '')) throw new Error('Backup contains an invalid Storage bucket name.');
      const options = {
        public: !!bucket.public,
        fileSizeLimit: bucket.file_size_limit || undefined,
        allowedMimeTypes: bucket.allowed_mime_types || undefined
      };
      if (currentNames.has(bucket.name)) continue;
      const { error: createError } = await sb.storage.createBucket(bucket.name, options);
      if (createError) throw new Error('Could not create Storage bucket "' + bucket.name + '": ' + createError.message);
      createdBuckets.push(bucket.name);
      currentNames.add(bucket.name);
    }
  }

  async function applyBucketSettings(backupBuckets) {
    for (const bucket of backupBuckets || []) {
      const { error } = await sb.storage.updateBucket(bucket.name, {
        public: !!bucket.public,
        fileSizeLimit: bucket.file_size_limit || undefined,
        allowedMimeTypes: bucket.allowed_mime_types || undefined
      });
      if (error) throw new Error('Could not restore settings for Storage bucket "' + bucket.name + '": ' + error.message);
    }
  }

  function validateStorageObjects(objects, buckets) {
    if (!Array.isArray(objects) || !Array.isArray(buckets)) throw new Error('Backup is missing its Storage bucket or object inventory.');
    const bucketNames = new Set(buckets.map(b => b && b.name).filter(Boolean));
    if (bucketNames.size !== buckets.length) throw new Error('Backup contains duplicate or invalid Storage bucket names.');
    const seen = new Set();
    const bucketCounts = new Map();
    const bucketBytes = new Map();
    for (const object of objects) {
      if (!object || typeof object.bucket !== 'string' || typeof object.path !== 'string' ||
          !object.path || object.path.startsWith('/') || object.path === STAGING_ROOT || object.path.startsWith(STAGING_ROOT + '/') ||
          object.path.split('/').some(part => part === '..' || !part) || !bucketNames.has(object.bucket) ||
          typeof object.base64 !== 'string' || !Number.isInteger(Number(object.size)) || Number(object.size) < 0) throw new Error('Backup contains an invalid Storage object entry.');
      const key = object.bucket + '/' + object.path;
      if (seen.has(key)) throw new Error('Backup contains duplicate Storage path: ' + key);
      seen.add(key);
      if (!/^[A-Za-z0-9+/]*={0,2}$/.test(object.base64)) throw new Error('Backup contains invalid file data for ' + key);
      if (object.sha256 && !/^[a-f0-9]{64}$/i.test(object.sha256)) throw new Error('Backup contains an invalid SHA-256 checksum for ' + key);
      bucketCounts.set(object.bucket, (bucketCounts.get(object.bucket) || 0) + 1);
      bucketBytes.set(object.bucket, (bucketBytes.get(object.bucket) || 0) + Number(object.size));
    }
    for (const bucket of buckets) {
      if (bucket.object_count != null && Number(bucket.object_count) !== (bucketCounts.get(bucket.name) || 0)) throw new Error('Storage object count mismatch for bucket ' + bucket.name + '.');
      if (bucket.object_bytes != null && Number(bucket.object_bytes) !== (bucketBytes.get(bucket.name) || 0)) throw new Error('Storage byte count mismatch for bucket ' + bucket.name + '.');
    }
  }

  async function removeStagedObjects(staged) {
    for (const item of staged) {
      try { await sb.storage.from(item.bucket).remove([item.stagingPath]); } catch (_) {}
    }
  }

  window.restoreFullBackup = async function () {
    let staged = [];
    const createdBuckets = [];
    let databaseCommitted = false;
    let restoreJobId = null;
    let restoreCommitUncertain = false;
    try {
      assertSuperadmin();
      const fileInput = document.getElementById('fullRestoreFile');
      const confirmInput = document.getElementById('fullRestoreConfirm');
      const file = fileInput && fileInput.files && fileInput.files[0];
      if (!file) throw new Error('Choose a MY LIB full backup file first.');
      if (!confirmInput || confirmInput.value.trim() !== 'RESTORE FULL BACKUP') {
        throw new Error('Type RESTORE FULL BACKUP exactly to confirm.');
      }

      setStatus('Reading and validating backup package…');
      const backup = JSON.parse(await decompressBackup(file));
      if (!backup || backup.format !== 'MYLIB_COMPLETE_BACKUP_PACKAGE' || backup.version !== 1 ||
          !backup.database || backup.database.format !== 'MYLIB_FULL_BACKUP' ||
          !backup.database.manifest || !backup.database.tables) {
        throw new Error('This is not a supported complete MY LIB backup package.');
      }
      const manifest = backup.database.manifest;
      if (!Array.isArray(manifest.tables) || Object.keys(backup.database.tables).length !== manifest.tables.length ||
          !backup.integrity || Number(backup.integrity.database_table_count) !== manifest.tables.length) {
        throw new Error('Backup table inventory is incomplete.');
      }
      let verifiedDatabaseRows = 0;
      for (const table of manifest.tables) {
        const rows = backup.database.tables[table.table];
        if (!Array.isArray(rows) || rows.length !== Number(table.row_count)) {
          throw new Error('Backup row-count check failed for ' + table.table + '.');
        }
        verifiedDatabaseRows += rows.length;
      }
      if (Number(backup.integrity.database_row_count) !== verifiedDatabaseRows) throw new Error('Backup database total row count does not match its manifest.');
      validateStorageObjects(backup.storage && backup.storage.objects, backup.storage && backup.storage.buckets);
      const verifiedStorageBytes = backup.storage.objects.reduce((sum, o) => sum + Number(o.size || 0), 0);
      if (Number(backup.integrity.storage_bucket_count) !== backup.storage.buckets.length ||
          Number(backup.integrity.storage_object_count) !== backup.storage.objects.length ||
          Number(backup.integrity.storage_bytes) !== verifiedStorageBytes) throw new Error('Backup Storage totals do not match the file inventory.');

      const backupId = (crypto.randomUUID ? crypto.randomUUID() : String(Date.now()) + '-' + Math.random().toString(36).slice(2));
      // Check the recovery backend before making any Storage change.
      setStatus('Creating restore staging job and uploading database rows in small batches…');
      const { data: restoreJob, error: restoreStartError } = await sb.rpc('superadmin_restore_start', {
        p_manifest: manifest
      });
      if (restoreStartError) throw new Error(restoreStartError.code === 'PGRST202' ? 'Recovery is not enabled on this deployment. Database and Storage backups can still be downloaded.' : 'Could not start database restore staging: ' + restoreStartError.message);
      restoreJobId = restoreJob && restoreJob.job_id;
      if (!restoreJobId) throw new Error('Database restore staging did not return a job ID.');
      await ensureBuckets(backup.storage.buckets || [], createdBuckets);

      for (let t = 0; t < manifest.tables.length; t++) {
        const table = manifest.tables[t];
        const rows = backup.database.tables[table.table];
        for (let offset = 0; offset < rows.length; offset += RESTORE_PAGE) {
          const pageRows = rows.slice(offset, offset + RESTORE_PAGE);
          setStatus('Staging database table ' + (t + 1) + '/' + manifest.tables.length + ': ' + table.table +
            ' (' + Math.min(offset + pageRows.length, rows.length) + '/' + rows.length + ')…');
          const { error } = await sb.rpc('superadmin_restore_stage_page', {
            p_job_id: restoreJobId, p_table: table.table, p_rows: pageRows, p_offset: offset
          });
          if (error) throw new Error('Could not stage restore rows for ' + table.table + ' at row ' + offset + ': ' + error.message);
        }
      }

      // Stage every Storage object under a separate prefix. If staging or the
      // database preflight fails, live object paths remain untouched.
      const objects = backup.storage.objects || [];
      for (let i = 0; i < objects.length; i++) {
        const object = objects[i];
        const stagingPath = STAGING_ROOT + '/' + backupId + '/' + object.path;
        setStatus('Staging Storage file ' + (i + 1) + '/' + objects.length + ': ' + object.bucket + '/' + object.path);
        const bytes = base64ToBytes(object.base64);
        if (Number(object.size) !== bytes.byteLength) throw new Error('Storage size check failed for ' + object.bucket + '/' + object.path + '.');
        if (object.sha256 && (await sha256Hex(bytes)) !== object.sha256) throw new Error('Storage SHA-256 integrity check failed for ' + object.bucket + '/' + object.path + '.');
        const blob = new Blob([bytes], { type: object.content_type || 'application/octet-stream' });
        const { error } = await sb.storage.from(object.bucket).upload(stagingPath, blob, {
          upsert: true,
          contentType: object.content_type || 'application/octet-stream',
          cacheControl: object.cache_control || '3600',
          metadata: object.user_metadata || undefined
        });
        if (error) throw new Error('Could not stage Storage object ' + object.bucket + '/' + object.path + ': ' + error.message);
        staged.push({ bucket: object.bucket, originalPath: object.path, stagingPath, contentType: object.content_type, cacheControl: object.cache_control, userMetadata: object.user_metadata, ownerId: object.owner_id });
      }

      setStatus('Running full database preflight and atomic restore transaction…');
      let restoreResult = null;
      const { data: commitData, error: restoreError } = await sb.rpc('superadmin_restore_commit', {
        p_job_id: restoreJobId
      });
      if (!restoreError) {
        restoreResult = commitData;
      } else {
        // A gateway timeout can occur after PostgreSQL commits. Query the durable
        // job status before deciding whether it is safe to remove staged files.
        const { data: statusData, error: statusError } = await sb.rpc('superadmin_restore_status', { p_job_id: restoreJobId });
        if (!statusError && statusData && statusData.status === 'committed') {
          restoreResult = statusData.result;
        } else {
          const { error: cancelError } = await sb.rpc('superadmin_restore_cancel', { p_job_id: restoreJobId });
          const { data: afterCancel, error: afterCancelError } = await sb.rpc('superadmin_restore_status', { p_job_id: restoreJobId });
          if (!afterCancelError && afterCancel && afterCancel.status === 'committed') {
            restoreResult = afterCancel.result;
          } else if (!afterCancelError && afterCancel && afterCancel.status === 'missing' && !cancelError) {
            restoreJobId = null;
            throw new Error('Database restore did not commit; staged data was cancelled. ' + restoreError.message);
          } else {
            restoreCommitUncertain = true;
            throw new Error('Could not confirm whether the database restore committed. Staged Storage files have been retained for safety. Check restore status before retrying. ' + restoreError.message);
          }
        }
      }
      if (!restoreResult || restoreResult.status !== 'database_restored') throw new Error('Database restore did not return a verified success status.');
      databaseCommitted = true;
      restoreJobId = null;

      const storageFailures = [];
      try { await applyBucketSettings(backup.storage.buckets || []); }
      catch (bucketError) { storageFailures.push('Storage bucket configuration: ' + bucketError.message); }
      const finalizedStorageObjects = [];
      for (let i = 0; i < staged.length; i++) {
        const item = staged[i];
        setStatus('Finalizing Storage file ' + (i + 1) + '/' + staged.length + ': ' + item.bucket + '/' + item.originalPath);
        const { data: blob, error: readError } = await sb.storage.from(item.bucket).download(item.stagingPath);
        if (readError) {
          storageFailures.push(item.bucket + '/' + item.originalPath + ': ' + readError.message);
          continue;
        }
        const stagedBytes = new Uint8Array(await blob.arrayBuffer());
        const expectedObject = (backup.storage.objects || []).find(o => o.bucket === item.bucket && o.path === item.originalPath);
        if (expectedObject && expectedObject.sha256 && (await sha256Hex(stagedBytes)) !== expectedObject.sha256) {
          storageFailures.push(item.bucket + '/' + item.originalPath + ': staged file checksum mismatch');
          continue;
        }
        const { error: writeError } = await sb.storage.from(item.bucket).upload(item.originalPath, blob, {
          upsert: true,
          contentType: item.contentType || blob.type || 'application/octet-stream',
          cacheControl: item.cacheControl || '3600',
          metadata: item.userMetadata || undefined
        });
        if (writeError) {
          storageFailures.push(item.bucket + '/' + item.originalPath + ': ' + writeError.message);
          continue;
        }
        const { data: finalBlob, error: verifyError } = await sb.storage.from(item.bucket).download(item.originalPath);
        if (verifyError || (expectedObject && expectedObject.sha256 && (await sha256Hex(new Uint8Array(await finalBlob.arrayBuffer()))) !== expectedObject.sha256)) {
          storageFailures.push(item.bucket + '/' + item.originalPath + ': final file verification failed' + (verifyError ? ' (' + verifyError.message + ')' : ''));
          continue;
        }
        await sb.storage.from(item.bucket).remove([item.stagingPath]);
        finalizedStorageObjects.push({ bucket: item.bucket, path: item.originalPath, owner_id: item.ownerId || null });
      }

      let ownershipResult = { ownership_updated: 0, ownership_skipped: 0 };
      const ownedObjects = finalizedStorageObjects.filter(o => o.owner_id);
      if (ownedObjects.length) {
        const { data: ownerData, error: ownerError } = await sb.rpc('superadmin_restore_storage_ownership', { p_objects: ownedObjects });
        if (ownerError) storageFailures.push('Storage ownership metadata: ' + ownerError.message);
        else ownershipResult = ownerData || ownershipResult;
      }
      if (ownershipResult.ownership_skipped > 0) storageFailures.push(ownershipResult.ownership_skipped + ' Storage object owner(s) could not be reassigned because the original Auth user is unavailable.');

      if (storageFailures.length) {
        setStatus('DATABASE RESTORED, BUT STORAGE FINALIZATION IS INCOMPLETE. ' + storageFailures.length +
          ' file(s) need retry. Re-run restore with the same backup to finish. First issue: ' + storageFailures[0], true);
      } else {
        setStatus('Full restore completed: database transaction committed; ' +
          Object.values(restoreResult.restored_rows_by_table || {}).reduce((a, n) => a + Number(n || 0), 0).toLocaleString() +
          ' rows restored/upserted; ' + staged.length + ' Storage files finalized. ' +
          'Preserved tables: ' + ((restoreResult.preserved_tables || []).join(', ') || 'none') +
          '. Secret-bearing settings merged with live secret values: ' + ((restoreResult.secret_configuration_tables_merged || []).join(', ') || 'none') +
          '. Storage ownership restored for ' + Number(ownershipResult.ownership_updated || 0) + ' file(s). Supabase Auth users and Superadmin accounts were not created or deleted.');
      }
      if (confirmInput) confirmInput.value = '';
    } catch (error) {
      console.error('MY LIB full restore failed:', error);
      if (!databaseCommitted && restoreJobId && !restoreCommitUncertain) {
        try {
          const { data: jobStatus } = await sb.rpc('superadmin_restore_status', { p_job_id: restoreJobId });
          if (jobStatus && jobStatus.status === 'committed') databaseCommitted = true;
          else {
            await sb.rpc('superadmin_restore_cancel', { p_job_id: restoreJobId });
            const { data: finalStatus } = await sb.rpc('superadmin_restore_status', { p_job_id: restoreJobId });
            if (finalStatus && finalStatus.status === 'committed') databaseCommitted = true;
            else restoreJobId = null;
          }
        } catch (_) { restoreCommitUncertain = true; }
      }
      if (!databaseCommitted && !restoreCommitUncertain) {
        await removeStagedObjects(staged);
        for (const bucketName of createdBuckets) {
          try { await sb.storage.deleteBucket(bucketName); } catch (_) {}
        }
        setStatus(error.message || String(error), true);
      } else if (restoreCommitUncertain) {
        setStatus('RESTORE COMMIT STATUS UNCERTAIN. No staged Storage files or buckets were deleted. Do not retry until the database restore status is checked. ' + (error.message || String(error)), true);
      } else {
        setStatus('Database restore committed, but Storage finalization needs attention. The staged files were retained where possible; retry Storage finalization using the same backup. ' + (error.message || String(error)), true);
      }
    }
  };
})();

