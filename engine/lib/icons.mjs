// Open-source icon libraries a project can choose in its design tokens
// (.patternflow-ai-factory/design/tokens.json, `icon.library`). MUI is the default. Each entry names
// the React package, its license and the styles the library ships.
export const DEFAULT_ICON_LIBRARY = 'mui';

export const ICON_LIBRARIES = {
  mui: {
    name: 'Material Icons (MUI)',
    package: '@mui/icons-material',
    license: 'MIT',
    styles: ['filled', 'outlined', 'rounded', 'sharp', 'two-tone'],
    defaultStyle: 'outlined',
    homepage: 'https://mui.com/material-ui/material-icons/',
  },
  lucide: {
    name: 'Lucide',
    package: 'lucide-react',
    license: 'ISC',
    styles: ['outline'],
    defaultStyle: 'outline',
    homepage: 'https://lucide.dev',
  },
  heroicons: {
    name: 'Heroicons',
    package: '@heroicons/react',
    license: 'MIT',
    styles: ['outline', 'solid', 'mini', 'micro'],
    defaultStyle: 'outline',
    homepage: 'https://heroicons.com',
  },
  tabler: {
    name: 'Tabler Icons',
    package: '@tabler/icons-react',
    license: 'MIT',
    styles: ['outline', 'filled'],
    defaultStyle: 'outline',
    homepage: 'https://tabler.io/icons',
  },
  phosphor: {
    name: 'Phosphor Icons',
    package: '@phosphor-icons/react',
    license: 'MIT',
    styles: ['thin', 'light', 'regular', 'bold', 'fill', 'duotone'],
    defaultStyle: 'regular',
    homepage: 'https://phosphoricons.com',
  },
  bootstrap: {
    name: 'Bootstrap Icons',
    package: 'react-bootstrap-icons',
    license: 'MIT',
    styles: ['outline', 'fill'],
    defaultStyle: 'outline',
    homepage: 'https://icons.getbootstrap.com',
  },
  iconoir: {
    name: 'Iconoir',
    package: 'iconoir-react',
    license: 'MIT',
    styles: ['regular', 'solid'],
    defaultStyle: 'regular',
    homepage: 'https://iconoir.com',
  },
  radix: {
    name: 'Radix Icons',
    package: '@radix-ui/react-icons',
    license: 'MIT',
    styles: ['outline'],
    defaultStyle: 'outline',
    homepage: 'https://www.radix-ui.com/icons',
  },
};
