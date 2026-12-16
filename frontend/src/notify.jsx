import { Button, Group } from '@mantine/core';
import { notifications } from '@mantine/notifications';

const options = { withBorder: true, closeButtonProps: { 'aria-label': 'Dismiss' } };
export const notifySuccess = message => notifications.show({ ...options, color: 'green', message });
export const notifyError = message => notifications.show({ ...options, color: 'red', title: 'Something went wrong', message, autoClose: 8000 });

// Stays longer than other messages so there is time to choose Undo.
export function notifyUndo(message, onUndo) {
  const id = notifications.show({
    ...options, color: 'green', autoClose: 10000,
    message: <Group justify="space-between" wrap="nowrap">
      {message}
      <Button size="compact-sm" variant="light" onClick={() => { notifications.hide(id); onUndo(); }}>Undo</Button>
    </Group>
  });
}
