import { Button, createTheme, Input, MantineProvider, Modal } from '@mantine/core';
import { Notifications } from '@mantine/notifications';

export const showPasswordLabel = { 'aria-label': 'Show or hide password' };

const theme = createTheme({
  primaryColor: 'brand',
  primaryShade: 7, // Dark enough for white text: 4.8:1, where 4.5:1 is the minimum.
  black: '#25242a',
  colors: { brand: ['#fff3ed', '#ffe2d3', '#ffc3a6', '#ffa177', '#fd844f', '#fa7030', '#f56218', '#c9450a', '#ab3b07', '#8f3106'] },
  fontFamily: 'Inter, ui-sans-serif, system-ui, sans-serif',
  defaultRadius: 'md',
  respectReducedMotion: true,
  components: {
    Button: Button.extend({ defaultProps: { fw: 700 } }),
    InputWrapper: Input.Wrapper.extend({ styles: { label: { fontWeight: 600 } } }),
    Modal: Modal.extend({ defaultProps: { centered: true, radius: 'lg', padding: 'lg', closeButtonProps: { 'aria-label': 'Close' } }, styles: { title: { fontSize: '1.2rem', fontWeight: 800 } } })
  }
});

// Mantine's default grey and red text is too light to read comfortably.
const cssVariablesResolver = () => ({
  variables: {}, dark: {},
  light: { '--mantine-color-dimmed': '#6b6972', '--mantine-color-placeholder': '#75737c', '--mantine-color-error': '#c62828' }
});

// `env="test"` turns off transitions, which jsdom cannot run.
export default function AppProviders({ env, children }) {
  return <MantineProvider theme={theme} cssVariablesResolver={cssVariablesResolver} env={env}>
    <Notifications position="top-right" limit={4} />
    {children}
  </MantineProvider>;
}
