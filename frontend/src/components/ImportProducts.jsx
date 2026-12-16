import { useRef, useState } from 'react';
import { Alert, Button, Group, List, Modal, ScrollArea, Stack, Text } from '@mantine/core';
import { request } from '../api.js';
import { plural } from '../format.js';
import { notifyError, notifySuccess } from '../notify.jsx';

// Choosing a file only checks it. Nothing is saved until the user confirms.
export default function ImportProducts({ onImported }) {
  const fileInput = useRef(null);
  const [opened, setOpened] = useState(false);
  const [check, setCheck] = useState(null);
  const [busy, setBusy] = useState(false);

  async function checkFile(event) {
    const input = event.currentTarget;
    const file = input.files[0];
    if (!file) return;
    setBusy(true);
    try {
      const csv = await file.text();
      const result = await request('/api/products/import', { method: 'POST', json: { csv, preview: true } });
      setCheck({ ...result, csv, fileName: file.name });
      setOpened(true);
    } catch (error) { notifyError(error.message); }
    input.value = ''; // Lets the same file be chosen again after it is corrected.
    setBusy(false);
  }
  async function importFile() {
    setBusy(true);
    try {
      const { imported, skipped } = await request('/api/products/import', { method: 'POST', json: { csv: check.csv } });
      notifySuccess(`${plural(imported, 'product')} imported, ${skipped} skipped.`);
      setOpened(false);
      if (imported > 0) onImported();
    } catch (error) { notifyError(error.message); }
    setBusy(false);
  }
  const close = () => { if (!busy) setOpened(false); };

  return <>
    <Button variant="default" loading={busy && !opened} onClick={() => fileInput.current.click()}>⤴ Import CSV</Button>
    <input ref={fileInput} type="file" accept=".csv" hidden aria-label="CSV file" onChange={checkFile} />
    <Modal opened={opened} onClose={close} title="Check your import">
      {check && <Stack>
        <Text size="sm" c="dimmed">{check.fileName}. Nothing has been saved yet.</Text>
        <Text><strong>{plural(check.imported, 'product')}</strong> ready to import.</Text>
        {check.skipped > 0 && <Alert color="yellow" title={`${plural(check.skipped, 'row')} will be skipped`}>
          <ScrollArea.Autosize mah={220}><List size="sm">{check.errors.map((line, index) => <List.Item key={index}>{line}</List.Item>)}</List></ScrollArea.Autosize>
        </Alert>}
        <Group justify="flex-end">
          <Button variant="default" disabled={busy} onClick={close}>Cancel</Button>
          <Button disabled={!check.imported} loading={busy} onClick={importFile}>Import {plural(check.imported, 'product')}</Button>
        </Group>
      </Stack>}
    </Modal>
  </>;
}
