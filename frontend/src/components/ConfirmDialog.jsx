import { Alert, Button, Group, Modal, Stack } from '@mantine/core';
import { useSubmit } from '../useSubmit.js';

// Asks before an action. It stays open and shows the reason if `onConfirm` fails.
export default function ConfirmDialog({ opened, title, button, color, keepLabel, onClose, onConfirm, children }) {
  return <Modal opened={opened} onClose={onClose} title={title}>
    <ConfirmForm {...{ button, color, keepLabel, onClose, onConfirm }}>{children}</ConfirmForm>
  </Modal>;
}
function ConfirmForm({ button, color, keepLabel, onClose, onConfirm, children }) {
  const { busy, error, onSubmit } = useSubmit(onConfirm);
  return <form onSubmit={onSubmit}><Stack>
    {children}
    {error && <Alert color="red" role="alert">{error}</Alert>}
    <Group justify="flex-end"><Button variant="default" onClick={onClose} data-autofocus>{keepLabel}</Button><Button type="submit" color={color} loading={busy}>{button}</Button></Group>
  </Stack></form>;
}
