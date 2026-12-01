import ChartPieIcon from "@heroicons/react/24/solid/ChartPieIcon"
import DocumentTextIcon from "@heroicons/react/24/solid/DocumentTextIcon"
import TableChartIcon from '@mui/icons-material/TableChart';
import StorageIcon from '@mui/icons-material/Storage';
import ElectricMeterIcon from '@mui/icons-material/ElectricMeter';
import AvTimer from '@mui/icons-material/AvTimer';
import AutoGraph from '@mui/icons-material/AutoGraph';
import Addchart from '@mui/icons-material/Addchart';
import ReceiptIcon from '@mui/icons-material/Receipt';
import TrendingUpIcon from '@mui/icons-material/TrendingUp';
import { SvgIcon } from '@mui/material';

export const items = [
  {
    href: '/',
    icon: (
      <SvgIcon>
        <ChartPieIcon />
      </SvgIcon>
    ),
    label: 'Gráficas'
  },
  {
    href: '/resumen',
    icon: (
      <SvgIcon>
        <TrendingUpIcon />
      </SvgIcon>
    ),
    label: 'Resumen'
  },
  {
    href: '/tabla21m',
    icon: (
      <SvgIcon>
        <TableChartIcon />
      </SvgIcon>
    ),
    label: 'Tabla 21M'
  },
  {
    href: '/databaseiusasol',
    icon: (
      <SvgIcon>
        <StorageIcon />
      </SvgIcon>
    ),
    label: 'Base de datos'
  },
  {
    href: '/medidores',
    icon: (
      <SvgIcon>
        <ElectricMeterIcon />
      </SvgIcon>
    ),
    label: 'Medidores'
  },
  {
    href: '/cincominutal',
    icon: (
      <SvgIcon>
        <AvTimer />
      </SvgIcon>
    ),
    label: '5 Minutales'
  },
  {
    href: '/porteo',
    icon: (
      <SvgIcon>
        <AutoGraph />
      </SvgIcon>
    ),
    label: 'Porteo'
  },
  {
    href: '/contratos',
    icon: (
      <SvgIcon>
        <DocumentTextIcon />
      </SvgIcon>
    ),
    label: 'Contratos'
  },
  {
    href: '/reportes',
    icon: (
      <SvgIcon>
        <Addchart />
      </SvgIcon>
    ),
    label: 'Reportes'
  },
  {
    href: '/facturacion',
    icon: (
      <SvgIcon>
        <ReceiptIcon />
      </SvgIcon>
    ),
    label: 'Facturación'
  },
  {
    href: '/listadoSFV',
    icon: (
      <SvgIcon>
        <StorageIcon />
      </SvgIcon>
    ),
    label: 'Listado SFV',
    adminOnly: true
  }
];
